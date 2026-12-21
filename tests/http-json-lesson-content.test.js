import test from 'node:test';
import {lessonExercises} from '../shared/lesson-exercises.js';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gradeLessonQuiz} from '../shared/lesson-quiz.js';
import {loadExercise} from '../server/exercise-registry.js';
import {validateCatalog} from '../scripts/validate-content.js';
import {createApp} from '../server/app.js';
const catalog=JSON.parse(readFileSync(new URL('../content/catalog.json',import.meta.url),'utf8'));
const lesson=catalog.lessons.find(l=>l.id==='http-json');
test('HTTP JSON chapter is linked, validates, and has registered practice and a graded quiz',()=>{
 assert.ok(catalog.modules.find(m=>m.id==='http').lessons.includes('http-json'));assert.deepEqual(validateCatalog(catalog),[]);
 const e=lessonExercises(lesson)[0],registry=loadExercise(e.id,catalog);assert.equal(e.id,'http-validate-tag');assert.equal(e.tests,registry.open);assert.ok(registry.hiddenTests.includes('TestValidateTagBodyLimit'));
 const answers=lesson.quiz.questions.map(q=>({id:q.id,answer:q.answer}));assert.equal(gradeLessonQuiz(lesson.quiz,{revision:lesson.quiz.revision,answers}).result.passed,true);
 answers.forEach(a=>{a.answer=(a.answer+1)%3});assert.equal(gradeLessonQuiz(lesson.quiz,{revision:lesson.quiz.revision,answers}).result.passed,false);
});
test('HTTP JSON chapter hides answers and preserves quiz and exercise draft through backup',async()=>{
 const app=createApp();await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${app.server.address().port}`;
 const request=async(path,method='GET',body)=>fetch(base+path,{method,headers:body?{'content-type':'application/json',origin:base}:{},body:body?JSON.stringify(body):undefined});
 try{const published=(await(await request('/api/catalog')).json()).lessons.find(l=>l.id==='http-json');assert.equal(lessonExercises(published)[0].solution,undefined);assert.ok(published.quiz.questions.every(q=>!('answer' in q)&&!('explanation' in q)));
 const answers=lesson.quiz.questions.map(q=>({id:q.id,answer:q.answer}));let response=await request('/api/lessons/http-json/quiz','POST',{revision:lesson.quiz.revision,answers});assert.equal(response.status,200);assert.equal((await response.json()).passed,true);
 response=await request('/api/drafts/http-validate-tag','PUT',{code:'package solution',version:0});assert.equal(response.status,200);
 const backup=await(await request('/api/backup')).json();assert.ok(backup.data.lesson_quiz_passes.some(p=>p.lesson==='http-json'));assert.ok(backup.data.drafts.some(d=>lessonExercises(d)[0]==='http-validate-tag'));assert.equal((await request('/api/backup/import','POST',backup)).status,200);
 const state=await(await request('/api/state')).json();assert.equal(state.progress.find(p=>p.lesson==='http-json').quiz_passed,1);assert.equal(state.drafts.find(d=>lessonExercises(d)[0]==='http-validate-tag').code,'package solution');
 }finally{await new Promise(r=>app.server.close(r));await app.closeLabs();app.db.close()}
});
