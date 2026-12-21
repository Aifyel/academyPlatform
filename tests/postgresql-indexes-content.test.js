import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {gradeLessonQuiz} from '../shared/lesson-quiz.js';

const catalog=JSON.parse(readFileSync(new URL('../content/catalog.json',import.meta.url),'utf8'));
const lesson=catalog.lessons.find(l=>l.id==='pg-indexes-plans');
const sql=lesson.content.blocks.filter(b=>b.type==='code'&&b.language==='sql').map(b=>b.text);

test('indexes chapter is published in PostgreSQL and its quiz grades correctly',()=>{
 assert.ok(catalog.modules.find(m=>m.id==='postgresql').lessons.includes(lesson.id));
 assert.equal(lesson.exercise,undefined);assert.equal(sql.length,5);
 const answers=lesson.quiz.questions.map(q=>({id:q.id,answer:q.answer}));
 assert.equal(gradeLessonQuiz(lesson.quiz,{revision:lesson.quiz.revision,answers}).result.passed,true);
 answers.forEach(a=>a.answer=1);
 assert.equal(gradeLessonQuiz(lesson.quiz,{revision:lesson.quiz.revision,answers}).result.passed,false);
});

test('published index and cursor queries filter tenants and page ties without gaps in PGlite',async()=>{
 const db=new PGlite();try{
  await db.waitReady;await db.exec(sql[0]);await db.exec(sql[1]);
  await db.exec(`INSERT INTO task_feed (id,tenant_id,status,created_at,title) VALUES
   (1,1,'open','2026-01-01T10:00:00Z','old'),
   (2,1,'open','2026-01-02T10:00:00Z','same time low'),
   (3,1,'open','2026-01-02T10:00:00Z','same time high'),
   (4,1,'done','2026-01-03T10:00:00Z','done'),
   (5,2,'open','2026-01-04T10:00:00Z','another tenant')`);
  const first=(await db.query(sql[2],[1,1])).rows;assert.deepEqual(first.map(x=>Number(x.id)),[3]);
  const second=(await db.query(sql[3],[1,first[0].created_at,first[0].id,1])).rows;assert.deepEqual(second.map(x=>Number(x.id)),[2]);
  const third=(await db.query(sql[3],[1,second[0].created_at,second[0].id,1])).rows;assert.deepEqual(third.map(x=>Number(x.id)),[1]);
  assert.equal((await db.query(sql[3],[1,third[0].created_at,third[0].id,1])).rows.length,0);
  assert.deepEqual((await db.query(sql[2],[2,10])).rows.map(x=>Number(x.id)),[5]);
  const explain=await db.query(sql[4],[1,2]);assert.ok(explain.rows.length>0);
 }finally{await db.close()}
});
