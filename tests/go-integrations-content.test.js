import test from 'node:test';
import {lessonExercises} from '../shared/lesson-exercises.js';
import assert from 'node:assert/strict';
import {readFileSync, mkdtempSync, mkdirSync, writeFileSync, copyFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {validateCatalog} from '../scripts/validate-content.js';
import {gradeLessonQuiz} from '../shared/lesson-quiz.js';
import {createApp} from '../server/app.js';

const catalog=JSON.parse(readFileSync(new URL('../content/catalog.json',import.meta.url),'utf8'));
const ids=['go-modules-packages','go-http-client'];
const lessons=ids.map(id=>catalog.lessons.find(l=>l.id===id));

test('integration lessons validate, link, grade and do not add exercises',()=>{
 assert.deepEqual(validateCatalog(catalog),[]);
 assert.deepEqual(catalog.modules.find(m=>m.id==='go-integrations').lessons,[...ids,'go-retry-budget']);
 for(const lesson of lessons){
  assert.ok(lesson);assert.equal(lessonExercises(lesson).length,3);
  const answers=lesson.quiz.questions.map(q=>({id:q.id,answer:q.answer}));
  assert.equal(gradeLessonQuiz(lesson.quiz,{revision:lesson.quiz.revision,answers}).result.passed,true);
  answers.forEach(a=>a.answer=(a.answer+1)%3);
  assert.equal(gradeLessonQuiz(lesson.quiz,{revision:lesson.quiz.revision,answers}).result.passed,false);
 }
});

test('trusted lesson module and HTTP example work and reject broken variants',{skip:!process.env.ACADEMY_TEST_GO},()=>{
 const root=mkdtempSync(join(tmpdir(),'academy-integrations-content-'));
 try{
  const project=join(root,'project');mkdirSync(join(project,'greeting'),{recursive:true});mkdirSync(join(project,'cmd','app'),{recursive:true});
  const blocks=lessons[0].content.blocks.filter(b=>b.type==='code');
  assert.deepEqual(blocks.map(b=>b.language),['text','go','go']);
  writeFileSync(join(project,'go.mod'),blocks[0].text);
  writeFileSync(join(project,'greeting','greeting.go'),blocks[1].text);
  writeFileSync(join(project,'cmd','app','main.go'),blocks[2].text);
  const run=(cwd,...args)=>spawnSync(process.env.ACADEMY_TEST_GO,args,{cwd,encoding:'utf8',timeout:120000,env:{...process.env,GOWORK:'off',GOPROXY:'off',GOTOOLCHAIN:'local'}});
  let result=run(project,'test','./...');assert.equal(result.status,0,`${result.error||''}\n${result.stdout}\n${result.stderr}`);
  result=run(project,'run','./cmd/app');assert.equal(result.status,0,`${result.error||''}\n${result.stdout}\n${result.stderr}`);assert.equal(result.stdout,'Hello, Go\n');
  const client=join(root,'client');mkdirSync(client);writeFileSync(join(client,'go.mod'),'module example.test/client\n\ngo 1.26\n');
  const source=lessons[1].content.blocks.find(b=>b.type==='code'&&b.language==='go').text;
  const file=join(client,'client.go');writeFileSync(file,source);
  copyFileSync(new URL('./fixtures/go-http-client/client_test.go',import.meta.url),join(client,'client_test.go'));
  result=run(client,'test','-race','-count=3','./...');assert.equal(result.status,0,`${result.error||''}\n${result.stdout}\n${result.stderr}`);
  for(const [before,after] of [['resp.StatusCode != http.StatusOK','resp.StatusCode == http.StatusOK'],['maxResponseBytes+1','maxResponseBytes']]){
   assert.ok(source.includes(before));writeFileSync(file,source.replace(before,after));result=run(client,'test','-count=1','./...');
   assert.equal(result.status,1,`${result.error||''}\n${result.stdout}\n${result.stderr}`);assert.match(result.stdout,/--- FAIL: Test/);
  }
 }finally{rmSync(root,{recursive:true,force:true})}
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
