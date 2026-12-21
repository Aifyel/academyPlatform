import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {gradeLessonQuiz} from '../shared/lesson-quiz.js';
import {buildDailyPlan} from '../src/planner.js';
import {validatePlan} from '../server/daily-plans.js';
import {createApp} from '../server/app.js';

const catalog=JSON.parse(readFileSync(new URL('../content/catalog.json',import.meta.url),'utf8'));
const ids=['pg-write-data','pg-schema-migrations'];
const lessons=ids.map(id=>catalog.lessons.find(l=>l.id===id));
const blocks=lesson=>lesson.content.blocks.filter(b=>b.type==='code'&&b.language==='sql').map(b=>b.text);

test('chapters have valid quizzes, no new assignments and remain in planning order',()=>{
 const module=catalog.modules.find(m=>m.id==='postgresql');assert.deepEqual(module.lessons.slice(module.lessons.indexOf(ids[0]),module.lessons.indexOf(ids[0])+2),ids);
 for(const lesson of lessons){
  assert.ok(lesson);assert.equal(lesson.exercise,undefined);assert.equal(lesson.exercises,undefined);
  const answers=lesson.quiz.questions.map(q=>({id:q.id,answer:q.answer}));
  assert.equal(gradeLessonQuiz(lesson.quiz,{revision:lesson.quiz.revision,answers}).result.passed,true);
  answers.forEach(a=>a.answer=(a.answer+1)%3);
  assert.equal(gradeLessonQuiz(lesson.quiz,{revision:lesson.quiz.revision,answers}).result.passed,false);
 }
 const sequence=catalog.modules.flatMap(m=>m.lessons);const until=sequence.indexOf(ids[0]);
 const state={progress:sequence.slice(0,until).map(lesson=>({lesson,completed:1,quiz_passed:1}))};
 const plan=buildDailyPlan(catalog,state,30,new Date('2026-01-01T00:00:00Z'));
 assert.equal(plan.find(x=>x.kind==='lesson').lesson,ids[0]);
 assert.equal(validatePlan('2026-01-01',30,plan.map(x=>({...x,done:false})),catalog),null);
});

test('published INSERT, conditional UPDATE, upsert and DELETE examples execute in PGlite',async()=>{
 const sql=blocks(lessons[0]);assert.equal(sql.length,5);const db=new PGlite();
 try{
  await db.waitReady;await db.exec(sql[0]);
  const inserted=(await db.query(sql[1],['external-1','First'])).rows[0];
  assert.equal(inserted.version,1);assert.equal(inserted.status,'open');
  const id=inserted.id;
  await assert.rejects(db.query(sql[1],['external-1','duplicate']));
  await assert.rejects(db.query(sql[1],['external-2','   ']));
  const changed=await db.query(sql[2],[id,1,'done']);assert.equal(changed.rows.length,1);assert.equal(changed.rows[0].version,2);
  assert.equal((await db.query(sql[2],[id,1,'open'])).rows.length,0);
  await assert.rejects(db.query(sql[2],[id,2,'invalid']));
  const first=(await db.query(sql[3],['external-1','Next'])).rows[0];
  const repeated=(await db.query(sql[3],['external-1','Next'])).rows[0];
  assert.equal(first.version,3);assert.equal(repeated.version,4);
  const second=(await db.query(sql[3],['external-2',"safe'); DELETE FROM app_tasks; --"])).rows[0];
  assert.equal(second.version,1);
  assert.equal((await db.query(sql[4],[second.id])).rows.length,0);
  assert.equal((await db.query(sql[4],[id])).rows.length,1);
  const remaining=await db.query('SELECT external_key, title FROM app_tasks ORDER BY external_key');
  assert.deepEqual(remaining.rows,[{external_key:'external-2',title:"safe'); DELETE FROM app_tasks; --"}]);
 }finally{await db.close()}
});

test('published migration steps and NOT VALID enforcement execute in PGlite',async()=>{
 const sql=blocks(lessons[1]);assert.equal(sql.length,6);const db=new PGlite();
 try{
  await db.waitReady;await db.exec(sql[0]);await db.exec("INSERT INTO contacts VALUES (1, 'Ada'), (2, 'Lin')");
  await db.exec(sql[1]);await db.query(sql[2],[0,1]);
  assert.deepEqual((await db.query('SELECT id, display_name FROM contacts ORDER BY id')).rows,[{id:1,display_name:'Ada'},{id:2,display_name:null}]);
  // For this test only, add NOT VALID before backfill is complete to verify its boundary.
  await db.exec(sql[3]);
  await assert.rejects(db.exec("INSERT INTO contacts (id,name) VALUES (3,'Old writer')"));
  await assert.rejects(db.exec(sql[4]));
  await db.query(sql[2],[1,2]);await db.query(sql[2],[1,2]);
  await db.exec(sql[4]);await db.exec(sql[5]);
  await assert.rejects(db.exec("INSERT INTO contacts (id,name) VALUES (3,'Old writer')"));
  assert.deepEqual((await db.query('SELECT id, name, display_name FROM contacts ORDER BY id')).rows,[{id:1,name:'Ada',display_name:'Ada'},{id:2,name:'Lin',display_name:'Lin'}]);
 }finally{await db.close()}
});

test('new quizzes hide answers and retain progress through backup',async()=>{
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
