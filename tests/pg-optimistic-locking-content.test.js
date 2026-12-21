import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,copyFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {PGlite} from '@electric-sql/pglite';
import {gradeLessonQuiz} from '../shared/lesson-quiz.js';
import {validateCatalog} from '../scripts/validate-content.js';
import {createApp} from '../server/app.js';
const catalog=JSON.parse(readFileSync(new URL('../content/catalog.json',import.meta.url),'utf8'));
const lesson=catalog.lessons.find(l=>l.id==='pg-optimistic-locking');
const blocks=language=>lesson.content.blocks.filter(b=>b.type==='code'&&b.language===language).map(b=>b.text);

test('optimistic update chapter has valid sequence and quiz; Go example uses the published SQL',()=>{
 assert.deepEqual(validateCatalog(catalog),[]);
 assert.ok(catalog.modules.find(m=>m.id==='postgresql').lessons.includes(lesson.id));
 const [schema,query]=blocks('sql'),[go]=blocks('go');assert.ok(schema);assert.ok(go.includes('`'+query+'`'));
 const answers=lesson.quiz.questions.map(q=>({id:q.id,answer:q.answer}));assert.equal(gradeLessonQuiz(lesson.quiz,{revision:1,answers}).result.passed,true);
 answers.forEach(a=>a.answer=1);assert.equal(gradeLessonQuiz(lesson.quiz,{revision:1,answers}).result.passed,false);
});

test('published SQL rejects stale and cross-tenant updates without overflowing the version in PGlite',async()=>{
 const [schema,query]=blocks('sql'),db=new PGlite();try{
  await db.exec(schema);await db.exec("INSERT INTO task_edits(tenant_id,id,title) VALUES (1,7,'old'),(2,7,'other')");
  const first=await db.query(query,["new'); DELETE FROM task_edits; --",1,7,1]);assert.equal(first.rows.length,1);
  assert.equal(first.rows[0].title,"new'); DELETE FROM task_edits; --");assert.equal(Number(first.rows[0].version),2);
  assert.equal((await db.query(query,['stale',1,7,1])).rows.length,0);
  assert.equal((await db.query(query,['no access',3,7,1])).rows.length,0);
  assert.equal((await db.query(query,['missing',1,8,1])).rows.length,0);
  const other=await db.query(query,['tenant two',2,7,1]);assert.equal(other.rows.length,1);assert.equal(Number(other.rows[0].version),2);
  await db.exec("UPDATE task_edits SET version = 9223372036854775807 WHERE tenant_id=1 AND id=7");
  assert.equal((await db.query(query,['overflow',1,7,'9223372036854775807'])).rows.length,0);
  const all=await db.query('SELECT tenant_id,title FROM task_edits ORDER BY tenant_id');assert.deepEqual(all.rows.map(x=>x.title),["new'); DELETE FROM task_edits; --",'tenant two']);
  await assert.rejects(db.exec('INSERT INTO task_edits VALUES (1,7,\'duplicate\',1)'));
  await assert.rejects(db.exec('INSERT INTO task_edits VALUES (1,9,\'invalid\',0)'));
 }finally{await db.close()}
});

test('published Go function passes trusted database/sql driver tests',{skip:!process.env.ACADEMY_TEST_GO},()=>{
 const root=mkdtempSync(join(tmpdir(),'academy-version-'));try{
  writeFileSync(join(root,'go.mod'),'module example.test/taskedit\n\ngo 1.26\n');writeFileSync(join(root,'task.go'),blocks('go')[0]+'\n');
  copyFileSync(new URL('./fixtures/pg-optimistic-locking/task_test.go',import.meta.url),join(root,'task_test.go'));
  const r=spawnSync(process.env.ACADEMY_TEST_GO,['test','-race','-count=3','./...'],{cwd:root,encoding:'utf8',timeout:120000,env:{...process.env,GOWORK:'off',GOPROXY:'off',GOTOOLCHAIN:'local'}});
  assert.equal(r.status,0,`${r.error||''}\n${r.stdout}\n${r.stderr}`);
 }finally{rmSync(root,{recursive:true,force:true})}
});

test('quiz progress for new chapter survives backup import',async()=>{
 const app=createApp(':memory:');await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${app.server.address().port}`;
 const req=(path,method='GET',body)=>fetch(base+path,{method,headers:body?{'content-type':'application/json',origin:base}:{},body:body?JSON.stringify(body):undefined});
 try{
  const visible=(await(await req('/api/catalog')).json()).lessons.find(l=>l.id===lesson.id);
  assert.ok(visible.quiz.questions.every(q=>!('answer'in q)&&!('explanation'in q)));
  const answers=lesson.quiz.questions.map(q=>({id:q.id,answer:q.answer}));assert.equal((await req(`/api/lessons/${lesson.id}/quiz`,'POST',{revision:1,answers})).status,200);
  const backup=await(await req('/api/backup')).json();assert.ok(backup.data.lesson_quiz_passes.some(p=>p.lesson===lesson.id));
  assert.equal((await req('/api/backup/import','POST',backup)).status,200);
  assert.equal((await(await req('/api/state')).json()).progress.find(p=>p.lesson===lesson.id).quiz_passed,1);
 }finally{await new Promise(r=>app.server.close(r));await app.closeLabs();app.db.close()}
});

test('real Docker PostgreSQL waits and rechecks stale version after concurrent commit',{skip:process.env.ACADEMY_DOCKER_INTEGRATION!=='1',timeout:240000},async()=>{
 const {createDockerPostgres}=await import('../server/docker-postgres.js');const lab=createDockerPostgres();let token,pending;
 try{
  const available=await lab.status();assert.equal(available.body.available,true,available.body.message||'postgres:17 is required');
  const started=await lab.start(true);assert.equal(started.status,201,JSON.stringify(started.body));token=started.body.session;
  const run=(slot,sql)=>lab.query(token,slot,sql),ok=async(slot,sql)=>{const r=await run(slot,sql);assert.equal(r.status,200,JSON.stringify(r.body));return r.body.sets};
  const [schema,query]=blocks('sql');await ok('A',schema);await ok('A',"INSERT INTO task_edits VALUES (1,7,'old',1)");
  for(const slot of ['A','B'])await ok(slot,'PREPARE acad_update(text,bigint,bigint,bigint) AS '+query);
  await ok('A','BEGIN');const first=await ok('A',"EXECUTE acad_update('first',1,7,1)");assert.equal(first[0].rows.length,1);
  pending=run('B',"EXECUTE acad_update('second',1,7,1)");let blocked=false;
  for(let i=0;i<50&&!blocked;i++){
   const rows=await ok('A',"SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND query LIKE 'EXECUTE acad_update%' AND cardinality(pg_blocking_pids(pid)) > 0)");
   blocked=rows[0].rows[0][0]===true;if(!blocked)await new Promise(r=>setTimeout(r,100));
  }
  assert.equal(blocked,true,'second update did not reach a lock wait');await ok('A','COMMIT');
  const second=await pending;pending=null;assert.equal(second.status,200,JSON.stringify(second.body));assert.equal(second.body.sets[0].rows.length,0);
  const rows=await ok('A','SELECT title, version FROM task_edits WHERE tenant_id=1 AND id=7');assert.deepEqual(rows[0].rows,[['first','2']]);
 }finally{
  if(token){await lab.query(token,'A','ROLLBACK').catch(()=>{});if(pending)await pending.catch(()=>{});await lab.stop(token)}await lab.close();
 }
});
