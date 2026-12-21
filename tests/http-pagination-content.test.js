import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, mkdtempSync, writeFileSync, copyFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {PGlite} from '@electric-sql/pglite';
import {gradeLessonQuiz} from '../shared/lesson-quiz.js';
import {validateCatalog} from '../scripts/validate-content.js';
import {createApp} from '../server/app.js';
const catalog=JSON.parse(readFileSync(new URL('../content/catalog.json',import.meta.url),'utf8'));
const lesson=catalog.lessons.find(l=>l.id==='http-pagination');
const code=language=>lesson.content.blocks.find(b=>b.type==='code'&&b.language===language).text;

test('HTTP pagination lesson is ordered, validated and quiz is graded',()=>{
 assert.deepEqual(validateCatalog(catalog),[]);
 assert.deepEqual(catalog.modules.find(m=>m.id==='http').lessons,['http-handlers','http-json','http-middleware-context','http-pagination']);
 const answers=lesson.quiz.questions.map(q=>({id:q.id,answer:q.answer}));
 assert.equal(gradeLessonQuiz(lesson.quiz,{revision:lesson.quiz.revision,answers}).result.passed,true);
 answers.forEach(a=>a.answer=1);assert.equal(gradeLessonQuiz(lesson.quiz,{revision:lesson.quiz.revision,answers}).result.passed,false);
});

test('published query pages independently per tenant and retains extra row for next page',async()=>{
 const db=new PGlite();try{
  await db.exec(`CREATE TABLE tasks (id bigint PRIMARY KEY, tenant_id bigint NOT NULL, title text NOT NULL);
   INSERT INTO tasks VALUES (1,1,'one'),(2,2,'other'),(3,1,'three'),(5,1,'five');`);
  const sql=code('sql'),limit=2;
  const one=(await db.query(sql,[1,0,limit+1])).rows;assert.deepEqual(one.map(x=>Number(x.id)),[1,3,5]);
  const page=one.slice(0,limit);const two=(await db.query(sql,[1,page.at(-1).id,limit+1])).rows;
  assert.deepEqual(two.map(x=>Number(x.id)),[5]);
  assert.deepEqual((await db.query(sql,[2,0,limit+1])).rows.map(x=>Number(x.id)),[2]);
  assert.deepEqual((await db.query(sql,[1,5,limit+1])).rows,[]);
 }finally{await db.close()}
});

test('published pagination parser passes trusted Go boundary tests',{skip:!process.env.ACADEMY_TEST_GO},()=>{
 const root=mkdtempSync(join(tmpdir(),'academy-pagination-'));
 try{
  writeFileSync(join(root,'go.mod'),'module example.test/pagination\n\ngo 1.26\n');
  writeFileSync(join(root,'pagination.go'),code('go')+'\n');
  copyFileSync(new URL('./fixtures/http-pagination/pagination_test.go',import.meta.url),join(root,'pagination_test.go'));
  const result=spawnSync(process.env.ACADEMY_TEST_GO,['test','-race','-count=3','./...'],{cwd:root,encoding:'utf8',timeout:120000,env:{...process.env,GOWORK:'off',GOPROXY:'off',GOTOOLCHAIN:'local'}});
  assert.equal(result.status,0,`${result.error||''}\n${result.stdout}\n${result.stderr}`);
 }finally{rmSync(root,{recursive:true,force:true})}
});

test('pagination quiz answers are hidden and progress survives a backup import',async()=>{
 const app=createApp(':memory:');await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${app.server.address().port}`;
 const req=(path,method='GET',body)=>fetch(base+path,{method,headers:body?{'content-type':'application/json',origin:base}:{},body:body?JSON.stringify(body):undefined});
 try{
  const item=(await(await req('/api/catalog')).json()).lessons.find(l=>l.id===lesson.id);
  assert.ok(item.quiz.questions.every(q=>!('answer' in q)&&!('explanation' in q)));
  const answers=lesson.quiz.questions.map(q=>({id:q.id,answer:q.answer}));
  assert.equal((await req(`/api/lessons/${lesson.id}/quiz`,'POST',{revision:lesson.quiz.revision,answers})).status,200);
  const backup=await(await req('/api/backup')).json();assert.ok(backup.data.lesson_quiz_passes.some(p=>p.lesson===lesson.id));
  assert.equal((await req('/api/backup/import','POST',backup)).status,200);
  assert.equal((await(await req('/api/state')).json()).progress.find(p=>p.lesson===lesson.id).quiz_passed,1);
 }finally{await new Promise(r=>app.server.close(r));await app.closeLabs();app.db.close()}
});

test('published composite cursor continues after an equal timestamp without skips or repeats',async()=>{
 const composite=lesson.content.blocks.find(b=>b.type==='code'&&b.language==='sql'&&b.text.includes('(created_at, id) >'));assert.ok(composite);
 const db=new PGlite();try{
  await db.exec(`CREATE TABLE tasks (id bigint PRIMARY KEY, tenant_id bigint NOT NULL, title text NOT NULL, created_at timestamptz NOT NULL);
   INSERT INTO tasks VALUES (1,1,'a','2026-01-01T10:00:00Z'),(2,1,'b','2026-01-01T10:00:00Z'),(3,1,'c','2026-01-01T10:00:00Z'),(4,1,'d','2026-01-01T11:00:00Z'),(5,2,'other tenant','2026-01-01T09:00:00Z'),(6,1,'earlier high id','2026-01-01T09:00:00Z')`);
  const ids=r=>r.rows.map(x=>Number(x.id));
  assert.deepEqual(ids(await db.query(composite.text,[1,'1970-01-01T00:00:00Z',0,3])),[6,1,2]);
  assert.deepEqual(ids(await db.query(composite.text,[1,'2026-01-01T10:00:00Z',2,3])),[3,4]);
  assert.deepEqual(ids(await db.query(composite.text,[1,'2026-01-01T11:00:00Z',4,3])),[]);
 }finally{await db.close()}
});
