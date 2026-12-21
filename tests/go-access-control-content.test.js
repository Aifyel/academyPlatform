import test from 'node:test';
import {lessonExercises} from '../shared/lesson-exercises.js';
import assert from 'node:assert/strict';
import {readFileSync, mkdtempSync, writeFileSync, copyFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {PGlite} from '@electric-sql/pglite';
import {validateCatalog} from '../scripts/validate-content.js';
import {gradeLessonQuiz} from '../shared/lesson-quiz.js';
import {createApp} from '../server/app.js';

const catalog=JSON.parse(readFileSync(new URL('../content/catalog.json',import.meta.url),'utf8'));
const ids=['go-authentication-boundaries','go-resource-authorization'];
const lessons=ids.map(id=>catalog.lessons.find(l=>l.id===id));

test('access-control lessons validate, link, grade and add no exercises',()=>{
 assert.deepEqual(validateCatalog(catalog),[]);
 assert.deepEqual(catalog.modules.find(m=>m.id==='go-access-control').lessons,ids);
 for(const lesson of lessons){
  assert.ok(lesson);assert.equal(lessonExercises(lesson).length,3);
  const answers=lesson.quiz.questions.map(q=>({id:q.id,answer:q.answer}));
  assert.equal(gradeLessonQuiz(lesson.quiz,{revision:lesson.quiz.revision,answers}).result.passed,true);
  answers.forEach(a=>a.answer=(a.answer+1)%3);
  assert.equal(gradeLessonQuiz(lesson.quiz,{revision:lesson.quiz.revision,answers}).result.passed,false);
 }
});

test('trusted authorization example enforces the illustrated policy with fakes',{skip:!process.env.ACADEMY_TEST_GO},()=>{
 const root=mkdtempSync(join(tmpdir(),'academy-authz-content-'));
 try{
  writeFileSync(join(root,'go.mod'),'module example.test/authz\n\ngo 1.26\n');
  const source=lessons[1].content.blocks.find(b=>b.type==='code'&&b.language==='go').text;
  const file=join(root,'handler.go');writeFileSync(file,source);
  copyFileSync(new URL('./fixtures/go-authz/handler_test.go',import.meta.url),join(root,'handler_test.go'));
  const run=()=>spawnSync(process.env.ACADEMY_TEST_GO,['test','-race','-count=3','./...'],{cwd:root,encoding:'utf8',timeout:120000,env:{...process.env,GOWORK:'off',GOPROXY:'off',GOTOOLCHAIN:'local'}});
  let result=run();assert.equal(result.status,0,`${result.error||''}\n${result.stdout}\n${result.stderr}`);
  for(const [before,after] of [['task.TenantID != principal.TenantID','false'],['principal.Role != "admin" && task.OwnerID != principal.UserID','false']]){
   assert.ok(source.includes(before));writeFileSync(file,source.replace(before,after));result=run();
   assert.equal(result.status,1,`${result.error||''}\n${result.stdout}\n${result.stderr}`);assert.match(result.stdout,/--- FAIL: Test/);
  }
 }finally{rmSync(root,{recursive:true,force:true})}
});

test('published SQL scopes lookup to tenant and treats parameters as values in PGlite',async()=>{
 const query=lessons[1].content.blocks.find(b=>b.type==='code'&&b.language==='sql').text;
 const db=new PGlite();try{
  await db.waitReady;
  await db.exec("CREATE TABLE tasks (id TEXT NOT NULL, tenant_id TEXT NOT NULL, owner_id TEXT NOT NULL, title TEXT NOT NULL, PRIMARY KEY (tenant_id, id)); INSERT INTO tasks VALUES ('task-1','org-1','alice','one'),('task-1','org-2','bob','two')");
  assert.deepEqual((await db.query(query,['org-1','task-1'])).rows,[{id:'task-1',tenant_id:'org-1',owner_id:'alice',title:'one'}]);
  assert.deepEqual((await db.query(query,['org-2','task-1'])).rows,[{id:'task-1',tenant_id:'org-2',owner_id:'bob',title:'two'}]);
  assert.deepEqual((await db.query(query,["org-1' OR TRUE --",'task-1'])).rows,[]);
 }finally{await db.close()}
});

test('new quizzes hide answers and retain passed progress through backup',async()=>{
 const app=createApp(':memory:');await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
 const base=`http://127.0.0.1:${app.server.address().port}`;
 const req=(path,method='GET',body)=>fetch(base+path,{method,headers:body?{'content-type':'application/json',origin:base}:{},body:body?JSON.stringify(body):undefined});
 try{
  const published=await(await req('/api/catalog')).json();
  for(const lesson of lessons){
   const item=published.lessons.find(l=>l.id===lesson.id);assert.ok(item.content.blocks.length);
   assert.ok(item.quiz.questions.every(q=>!('answer' in q)&&!('explanation' in q)));
   const answers=lesson.quiz.questions.map(q=>({id:q.id,answer:q.answer}));
   const response=await req(`/api/lessons/${lesson.id}/quiz`,'POST',{revision:lesson.quiz.revision,answers});
   assert.equal(response.status,200);assert.equal((await response.json()).passed,true);
  }
  const backup=await(await req('/api/backup')).json();
  for(const id of ids)assert.ok(backup.data.lesson_quiz_passes.some(p=>p.lesson===id));
  assert.equal((await req('/api/backup/import','POST',backup)).status,200);
  const state=await(await req('/api/state')).json();
  for(const id of ids)assert.equal(state.progress.find(p=>p.lesson===id).quiz_passed,1);
 }finally{await new Promise(r=>app.server.close(r));await app.closeLabs();app.db.close()}
});

test('published authentication example trusts only the verified subject in context',{skip:!process.env.ACADEMY_TEST_GO,timeout:120000},()=>{
 const root=mkdtempSync(join(tmpdir(),'academy-authn-content-'));
 try{
  writeFileSync(join(root,'go.mod'),'module example.test/authn\n\ngo 1.26\n');
  const source=lessons[0].content.blocks.find(b=>b.type==='code'&&b.language==='go').text;
  const file=join(root,'main.go');writeFileSync(file,source);
  const run=()=>spawnSync(process.env.ACADEMY_TEST_GO,['run','main.go'],{cwd:root,encoding:'utf8',timeout:90000,env:{...process.env,GOWORK:'off',GOPROXY:'off',GOTOOLCHAIN:'local'}});
  let result=run();assert.equal(result.status,0,`${result.error||''}\n${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout,/wrapped: 200 profile of alice/);assert.match(result.stdout,/unwrapped: 401 unauthorized/);
  const broken=source.replace('return subject, ok && subject != ""','return subject, ok || subject == ""');
  assert.notEqual(broken,source);writeFileSync(file,broken);result=run();
  assert.equal(result.status,1,`${result.error||''}\n${result.stdout}\n${result.stderr}`);assert.match(result.stdout+result.stderr,/unwrapped request: got 200, want 401/);
 }finally{rmSync(root,{recursive:true,force:true})}
});
