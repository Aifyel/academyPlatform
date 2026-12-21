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
const ids=['go-service-configuration','go-service-lifecycle'];
const lessons=ids.map(id=>catalog.lessons.find(l=>l.id===id));

test('service lessons validate, link, grade and do not add exercises',()=>{
 assert.deepEqual(validateCatalog(catalog),[]);
 assert.deepEqual(catalog.modules.find(m=>m.id==='go-service').lessons,ids);
 for(const lesson of lessons){
  assert.ok(lesson);assert.equal(lessonExercises(lesson).length,3);
  assert.equal(lesson.content.blocks.filter(b=>b.type==='code'&&b.language==='go').length,1);
  const answers=lesson.quiz.questions.map(q=>({id:q.id,answer:q.answer}));
  assert.equal(gradeLessonQuiz(lesson.quiz,{revision:lesson.quiz.revision,answers}).result.passed,true);
  answers.forEach(a=>a.answer=(a.answer+1)%3);
  assert.equal(gradeLessonQuiz(lesson.quiz,{revision:lesson.quiz.revision,answers}).result.passed,false);
 }
});

test('published Go code passes trusted tests and rejects two broken variants',{skip:!process.env.ACADEMY_TEST_GO},()=>{
 const root=mkdtempSync(join(tmpdir(),'academy-service-content-'));
 try{
  writeFileSync(join(root,'go.mod'),'module example.test/service\n\ngo 1.26\n');
  const paths=[];
  for(const [i,lesson] of lessons.entries()){
   const dir=join(root,`lesson${i}`);mkdirSync(dir);
   const source=lesson.content.blocks.find(b=>b.type==='code'&&b.language==='go').text;
   const path=join(dir,'example.go');writeFileSync(path,source);paths.push(path);
   const fixture=i===0?'go-service-config':'go-service-lifecycle';
   copyFileSync(new URL(`./fixtures/${fixture}/service_test.go`,import.meta.url),join(dir,'service_test.go'));
  }
  const run=(...args)=>spawnSync(process.env.ACADEMY_TEST_GO,args,{cwd:root,encoding:'utf8',timeout:120000,env:{...process.env,GOWORK:'off',GOPROXY:'off',GOTOOLCHAIN:'local'}});
  let result=run('test','-race','-count=3','./...');
  assert.equal(result.status,0,`${result.error||''}\n${result.stdout}\n${result.stderr}`);
  const mutations=[['port := 8080','port := 8081'],['if errors.Is(err, http.ErrServerClosed)', 'if false && errors.Is(err, http.ErrServerClosed)']];
  for(const [i,[before,after]] of mutations.entries()){
   const original=readFileSync(paths[i],'utf8');assert.ok(original.includes(before));writeFileSync(paths[i],original.replace(before,after));
   result=run('test','-count=1',`./lesson${i}`);
   assert.equal(result.status,1,`mutation ${i}: ${result.error||''}\n${result.stdout}\n${result.stderr}`);
   assert.match(result.stdout,/--- FAIL: Test/);writeFileSync(paths[i],original);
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
