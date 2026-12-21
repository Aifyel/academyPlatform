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
const retry=catalog.lessons.find(l=>l.id==='go-retry-budget');
const outbox=catalog.lessons.find(l=>l.id==='pg-transactional-outbox');
const blocks=(lesson,lang)=>lesson.content.blocks.filter(b=>b.type==='code'&&b.language===lang).map(b=>b.text);

test('resilience chapters validate, sequence correctly and quizzes reject incorrect answers',()=>{
 assert.deepEqual(validateCatalog(catalog),[]);
 for(const lesson of [retry,outbox]){
  assert.ok(catalog.modules.find(m=>m.id===lesson.module).lessons.includes(lesson.id));
  const answers=lesson.quiz.questions.map(q=>({id:q.id,answer:q.answer}));assert.equal(gradeLessonQuiz(lesson.quiz,{revision:1,answers}).result.passed,true);
  answers.forEach(a=>a.answer=1);assert.equal(gradeLessonQuiz(lesson.quiz,{revision:1,answers}).result.passed,false);
 }
 assert.equal(blocks(outbox,'sql').length,5);assert.equal(blocks(retry,'go').length,1);
});

test('published outbox SQL rolls back atomically and enforces lease tokens in PGlite',async()=>{
 const [schema,create,event,claim,complete]=blocks(outbox,'sql');const db=new PGlite();try{
  await db.exec(schema);await db.exec('BEGIN');await db.query(create,[1]);await db.query(event,[100,1]);await db.exec('ROLLBACK');
  assert.equal((await db.query('SELECT * FROM orders_demo')).rows.length,0);assert.equal((await db.query('SELECT * FROM outbox_demo')).rows.length,0);
  await db.exec('BEGIN');await db.query(create,[1]);await db.query(event,[100,1]);await db.exec('COMMIT');
  await assert.rejects(db.query(event,[100,1]));await assert.rejects(db.query(event,[101,2]));
  const first=await db.query(claim,[1,'lease-a']);assert.equal(first.rows.length,1);assert.equal(Number(first.rows[0].event_id),100);
  assert.equal((await db.query(claim,[1,'lease-b'])).rows.length,0);
  assert.equal((await db.query(complete,[100,'lease-b'])).rows.length,0);
  await db.exec("UPDATE outbox_demo SET lease_until = statement_timestamp() - interval '1 second' WHERE event_id = 100");
  assert.equal((await db.query(complete,[100,'lease-a'])).rows.length,0);
  assert.equal((await db.query(claim,[1,'lease-b'])).rows.length,1);
  assert.equal((await db.query(complete,[100,'lease-a'])).rows.length,0);
  assert.equal((await db.query(complete,[100,'lease-b'])).rows.length,1);
  assert.equal((await db.query(claim,[1,'lease-c'])).rows.length,0);
  const row=(await db.query('SELECT published_at,lease_token,lease_until FROM outbox_demo')).rows[0];assert.ok(row.published_at);assert.equal(row.lease_token,null);assert.equal(row.lease_until,null);
 }finally{await db.close()}
});

test('published retry example passes trusted Go tests',{skip:!process.env.ACADEMY_TEST_GO,timeout:120000},()=>{
 const root=mkdtempSync(join(tmpdir(),'academy-retry-'));try{
  writeFileSync(join(root,'go.mod'),'module example.test/retry\n\ngo 1.26\n');writeFileSync(join(root,'retry.go'),blocks(retry,'go')[0]+'\n');
  copyFileSync(new URL('./fixtures/go-retry-budget/retry_test.go',import.meta.url),join(root,'retry_test.go'));
  const r=spawnSync(process.env.ACADEMY_TEST_GO,['test','-race','-count=3','./...'],{cwd:root,encoding:'utf8',timeout:90000,env:{...process.env,GOWORK:'off',GOPROXY:'off',GOTOOLCHAIN:'local'}});
  assert.equal(r.status,0,`${r.error||''}\n${r.stdout}\n${r.stderr}`);
 }finally{rmSync(root,{recursive:true,force:true})}
});

test('both lesson quizzes hide answers and preserve results across backup',async()=>{
 const app=createApp(':memory:');await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${app.server.address().port}`;
 const req=(path,method='GET',body)=>fetch(base+path,{method,headers:body?{'content-type':'application/json',origin:base}:{},body:body?JSON.stringify(body):undefined});
 try{
  const visible=await(await req('/api/catalog')).json();
  for(const lesson of [retry,outbox]){
   const item=visible.lessons.find(l=>l.id===lesson.id);assert.ok(item.quiz.questions.every(q=>!('answer'in q)&&!('explanation'in q)));
   const answers=lesson.quiz.questions.map(q=>({id:q.id,answer:q.answer}));assert.equal((await req(`/api/lessons/${lesson.id}/quiz`,'POST',{revision:1,answers})).status,200);
  }
  const backup=await(await req('/api/backup')).json();assert.equal((await req('/api/backup/import','POST',backup)).status,200);
  const state=await(await req('/api/state')).json();for(const lesson of [retry,outbox])assert.equal(state.progress.find(p=>p.lesson===lesson.id).quiz_passed,1);
 }finally{await new Promise(r=>app.server.close(r));await app.closeLabs();app.db.close()}
});

test('real Docker PostgreSQL workers skip locked outbox rows and reclaim rollback',{skip:process.env.ACADEMY_DOCKER_INTEGRATION!=='1',timeout:240000},async()=>{
 const {createDockerPostgres}=await import('../server/docker-postgres.js');const lab=createDockerPostgres();let token;
 try{
  const available=await lab.status();assert.equal(available.body.available,true,available.body.message||'postgres:17 is required');
  const started=await lab.start(true);assert.equal(started.status,201,JSON.stringify(started.body));token=started.body.session;
  const run=(slot,sql)=>lab.query(token,slot,sql),ok=async(slot,sql)=>{const r=await run(slot,sql);assert.equal(r.status,200,JSON.stringify(r.body));return r.body.sets};
  const [schema,,,claim]=blocks(outbox,'sql');await ok('A',schema);
  await ok('A',"INSERT INTO orders_demo VALUES (1,'created'), (2,'created')");
  await ok('A',"INSERT INTO outbox_demo(event_id,order_id,payload) VALUES (1,1,'{}'),(2,2,'{}')");
  for(const slot of ['A','B'])await ok(slot,'PREPARE acad_claim(integer,text) AS '+claim);
  await ok('A','BEGIN');await ok('B','BEGIN');
  const first=await ok('A',"EXECUTE acad_claim(1,'lease-a')");assert.equal(first[0].rows[0][0],'1');
  const second=await ok('B',"EXECUTE acad_claim(1,'lease-b')");assert.equal(second[0].rows[0][0],'2');
  await ok('B','COMMIT');await ok('A','ROLLBACK');
  const again=await ok('A',"EXECUTE acad_claim(1,'lease-c')");assert.equal(again[0].rows[0][0],'1');
 }finally{if(token){await lab.query(token,'A','ROLLBACK').catch(()=>{});await lab.query(token,'B','ROLLBACK').catch(()=>{});await lab.stop(token)}await lab.close()}
});
