import test from 'node:test';
import {lessonExercises} from '../shared/lesson-exercises.js';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gradeLessonQuiz} from '../shared/lesson-quiz.js';
import {loadExercise} from '../server/exercise-registry.js';
import {createApp} from '../server/app.js';
const catalog=JSON.parse(readFileSync(new URL('../content/catalog.json',import.meta.url),'utf8'));
const lesson=catalog.lessons.find(l=>l.id==='control-flow');
test('control-flow lesson uses registered practice and a graded quiz',()=>{
 const e=lessonExercises(lesson)[0],registry=loadExercise(e.id,catalog);assert.equal(e.id,'first-invalid-limit');assert.equal(e.tests,registry.open);assert.ok(registry.hiddenTests.includes('TestFirstInvalidLimitInputUnchanged'));
 const answers=lesson.quiz.questions.map(q=>({id:q.id,answer:q.answer}));assert.equal(gradeLessonQuiz(lesson.quiz,{revision:lesson.quiz.revision,answers}).result.passed,true);
 answers.forEach(a=>{a.answer=(a.answer+1)%3});assert.equal(gradeLessonQuiz(lesson.quiz,{revision:lesson.quiz.revision,answers}).result.passed,false);
});
test('new quiz preserves old reading and note, and requires passing its own revision',async()=>{
 const app=createApp();app.db.prepare('INSERT INTO progress(lesson,completed,quiz_passed,updated) VALUES(?,?,?,?)').run('control-flow',1,1,'2026-01-01T00:00:00.000Z');app.db.prepare('INSERT INTO notes(lesson,text,updated) VALUES(?,?,?)').run('control-flow','Моя заметка','2026-01-01T00:00:00.000Z');
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${app.server.address().port}`;
 try{const state=async()=>(await(await fetch(base+'/api/state')).json());let data=await state(),progress=data.progress.find(p=>p.lesson==='control-flow');assert.equal(progress.completed,1);assert.equal(progress.quiz_passed,0);assert.equal(data.notes.find(n=>n.lesson==='control-flow').text,'Моя заметка');
 const published=(await(await fetch(base+'/api/catalog')).json()).lessons.find(l=>l.id==='control-flow');assert.equal(lessonExercises(published)[0].solution,undefined);assert.ok(published.quiz.questions.every(q=>!('answer' in q)&&!('explanation' in q)));
 const answers=lesson.quiz.questions.map(q=>({id:q.id,answer:q.answer}));const r=await fetch(base+'/api/lessons/control-flow/quiz',{method:'POST',headers:{'content-type':'application/json',origin:base},body:JSON.stringify({revision:lesson.quiz.revision,answers})});assert.equal(r.status,200);assert.equal((await r.json()).passed,true);data=await state();progress=data.progress.find(p=>p.lesson==='control-flow');assert.equal(progress.completed,1);assert.equal(progress.quiz_passed,1);assert.equal(progress.quiz_revision,lesson.quiz.revision);assert.equal(data.notes.find(n=>n.lesson==='control-flow').text,'Моя заметка');
 }finally{await new Promise(r=>app.server.close(r));await app.closeLabs();app.db.close()}
});
