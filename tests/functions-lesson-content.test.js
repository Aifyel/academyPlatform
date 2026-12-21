import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gradeLessonQuiz} from '../shared/lesson-quiz.js';
import {loadExercise} from '../server/exercise-registry.js';
import {createApp} from '../server/app.js';
const catalog=JSON.parse(readFileSync(new URL('../content/catalog.json',import.meta.url),'utf8'));
const lesson=catalog.lessons.find(l=>l.id==='functions');
test('functions chapter supplies a linked exercise, consistent open tests and graded questions',()=>{
 const e=lesson.exercises.find(x=>x.id==='adult-check');const registry=loadExercise(e.id,catalog);
 assert.equal(e.tests,registry.open);assert.ok(registry.hiddenTests.includes('TestIsAdultInvalid'));
 const answers=lesson.quiz.questions.map(q=>({id:q.id,answer:q.answer}));
 assert.equal(gradeLessonQuiz(lesson.quiz,{revision:lesson.quiz.revision,answers}).result.passed,true);
 for(const a of answers)a.answer=(a.answer+1)%3;
 assert.equal(gradeLessonQuiz(lesson.quiz,{revision:lesson.quiz.revision,answers}).result.passed,false);
 assert.ok(lesson.content.blocks.some(b=>b.type==='code'&&b.text.includes('func IsAdult')));
});
test('published questions hide keys and explanations, while grading reveals explanations',async()=>{
 const app=createApp();await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${app.server.address().port}`;
 try{const publicLesson=(await(await fetch(base+'/api/catalog')).json()).lessons.find(l=>l.id==='functions');assert.ok(publicLesson.quiz.questions.every(q=>!('answer' in q)&&!('explanation' in q)));assert.equal(publicLesson.exercises[0].id,'adult-check');assert.equal(publicLesson.exercises[0].solution,undefined);
 const answers=lesson.quiz.questions.map(q=>({id:q.id,answer:q.answer}));const r=await fetch(base+'/api/lessons/functions/quiz',{method:'POST',headers:{'content-type':'application/json',origin:base},body:JSON.stringify({revision:lesson.quiz.revision,answers})});assert.equal(r.status,200);const result=await r.json();assert.equal(result.passed,true);assert.equal(result.results.length,lesson.quiz.questions.length);assert.ok(result.results.every(x=>x.explanation));
 }finally{await new Promise(r=>app.server.close(r));await app.closeLabs();app.db.close()}
});
