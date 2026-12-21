import test from 'node:test';
import {lessonExercises} from '../shared/lesson-exercises.js';
import assert from 'node:assert/strict';
import {readFileSync, mkdtempSync, writeFileSync, copyFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {validateCatalog} from '../scripts/validate-content.js';
import {gradeLessonQuiz} from '../shared/lesson-quiz.js';
const catalog=JSON.parse(readFileSync(new URL('../content/catalog.json',import.meta.url),'utf8'));
const ids=['go-database-sql','go-database-transactions'];
const lessons=ids.map(id=>catalog.lessons.find(l=>l.id===id));
test('database chapters link, validate, grade and do not add exercises',()=>{
 assert.deepEqual(validateCatalog(catalog),[]);assert.deepEqual(catalog.modules.find(m=>m.id==='go-database').lessons,[...ids,'go-parameterized-queries']);
 for(const lesson of lessons){assert.ok(lesson);assert.equal(lessonExercises(lesson).length,3);assert.ok(lesson.content.blocks.some(b=>b.type==='code'&&b.language==='go'));const answers=lesson.quiz.questions.map(q=>({id:q.id,answer:q.answer}));assert.equal(gradeLessonQuiz(lesson.quiz,{revision:lesson.quiz.revision,answers}).result.passed,true);answers.forEach(a=>a.answer=(a.answer+1)%3);assert.equal(gradeLessonQuiz(lesson.quiz,{revision:lesson.quiz.revision,answers}).result.passed,false)}
});
test('trusted lesson Go examples work with the fake database driver',{skip:!process.env.ACADEMY_TEST_GO},()=>{
 const dir=mkdtempSync(join(tmpdir(),'academy-db-content-'));try{
  writeFileSync(join(dir,'go.mod'),'module example.test/store\n\ngo 1.26\n');
  lessons.forEach((lesson,i)=>writeFileSync(join(dir,`lesson${i}.go`),lesson.content.blocks.find(b=>b.type==='code'&&b.language==='go').text));
  copyFileSync(new URL('./fixtures/go-database/store_test.go',import.meta.url),join(dir,'store_test.go'));
  const result=spawnSync(process.env.ACADEMY_TEST_GO,['test','-race','-count=3','./...'],{cwd:dir,encoding:'utf8',timeout:120000,env:{...process.env,GOWORK:'off',GOPROXY:'off',GOTOOLCHAIN:'local'}});
  assert.equal(result.status,0,`${result.error||''}\n${result.stdout}\n${result.stderr}`);
 }finally{rmSync(dir,{recursive:true,force:true})}
});
test('new chapters are published without quiz answers and their progress survives backup',async()=>{
 const {createApp}=await import('../server/app.js');const app=createApp(':memory:');await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${app.server.address().port}`;
 const req=(path,method='GET',body)=>fetch(base+path,{method,headers:body?{'content-type':'application/json',origin:base}:{},body:body?JSON.stringify(body):undefined});
 try{const published=await(await req('/api/catalog')).json();for(const lesson of lessons){const item=published.lessons.find(l=>l.id===lesson.id);assert.ok(item.content.blocks.length);assert.ok(item.quiz.questions.every(q=>!('answer' in q)&&!('explanation' in q)));const answers=lesson.quiz.questions.map(q=>({id:q.id,answer:q.answer}));const result=await req(`/api/lessons/${lesson.id}/quiz`,'POST',{revision:lesson.quiz.revision,answers});assert.equal(result.status,200);assert.equal((await result.json()).passed,true)}
 const backup=await(await req('/api/backup')).json();for(const id of ids)assert.ok(backup.data.lesson_quiz_passes.some(p=>p.lesson===id));assert.equal((await req('/api/backup/import','POST',backup)).status,200);const state=await(await req('/api/state')).json();for(const id of ids)assert.equal(state.progress.find(p=>p.lesson===id).quiz_passed,1);
 }finally{await new Promise(r=>app.server.close(r));await app.closeLabs();app.db.close()}
});
