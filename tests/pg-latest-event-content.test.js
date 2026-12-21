import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {createApp} from '../server/app.js';
import {createDockerSqlAssignmentChecker} from '../server/docker-sql-assignment-checker.js';
import {validateSqlAssignments} from '../server/sql-assignments.js';
const catalog=JSON.parse(readFileSync(new URL('../content/catalog.json',import.meta.url),'utf8'));
const tasks=JSON.parse(readFileSync(new URL('../content/sql-assignments.json',import.meta.url),'utf8'));
const lesson=catalog.lessons.find(l=>l.id==='pg-latest-per-group');
const task=tasks.assignments.find(a=>a.id==='sql-latest-task-event');
const example=lesson.content.blocks.find(b=>b.type==='code'&&b.language==='sql').text;
const distinctOn=lesson.content.blocks.filter(b=>b.type==='code'&&b.language==='sql').map(b=>b.text)[1];assert.ok(distinctOn);
const alternative=`SELECT t.id, t.title, x.id AS event_id, x.status
FROM tasks t LEFT JOIN LATERAL (
 SELECT id, status FROM task_events e WHERE e.task_id=t.id
 ORDER BY occurred_at DESC,id DESC LIMIT 1
) x ON true ORDER BY t.id`;
const wrong={
 maxid:`SELECT t.id,t.title,e.id AS event_id,e.status FROM tasks t LEFT JOIN task_events e ON e.task_id=t.id AND e.id=(SELECT max(id) FROM task_events WHERE task_id=t.id) ORDER BY t.id`,
 inner:`WITH ranked AS (SELECT id,task_id,status,ROW_NUMBER() OVER(PARTITION BY task_id ORDER BY occurred_at DESC,id DESC) AS rn FROM task_events) SELECT t.id,t.title,r.id AS event_id,r.status FROM tasks t LEFT JOIN ranked r ON r.task_id=t.id WHERE r.rn=1 ORDER BY t.id`,
 maxtime:`SELECT t.id,t.title,e.id AS event_id,e.status FROM tasks t LEFT JOIN task_events e ON e.task_id=t.id AND e.occurred_at=(SELECT max(occurred_at) FROM task_events WHERE task_id=t.id) ORDER BY t.id`,
 status:`SELECT t.id,t.title,e.id AS event_id,e.status FROM tasks t LEFT JOIN LATERAL (SELECT id,status FROM task_events WHERE task_id=t.id AND status='open' ORDER BY occurred_at DESC,id DESC LIMIT 1) e ON true ORDER BY t.id`
};
const shape=r=>({columns:r.fields.map(f=>f.name),rows:r.rows});

test('latest-event SQL assignment is public without fixtures and has a linked lesson',()=>{
 assert.deepEqual(validateSqlAssignments(tasks),[]);assert.equal(task.cases.length,3);assert.equal(task.ordered,true);assert.equal(task.checkColumns,true);
 assert.ok(catalog.modules.find(m=>m.id==='postgresql').lessons.includes(lesson.id));
 assert.match(lesson.content.blocks.map(b=>JSON.stringify(b)).join(''),/Последнее событие каждой задачи/);
});

test('window and lateral solutions match known data and reject common mistakes in PGlite',async()=>{
 const db=new PGlite(),caught=new Set();try{
  for(const [i,fixture] of task.cases.entries()){
   await db.exec('BEGIN');try{
    await db.exec(fixture.setup);const expected=shape(await db.query(fixture.expected));
    assert.deepEqual(shape(await db.query(alternative)),expected);assert.deepEqual(shape(await db.query(example)),expected);assert.deepEqual(shape(await db.query(distinctOn)),expected);
    if(i===0)assert.deepEqual(expected.rows,[{id:1,title:'Alpha',event_id:3,status:'reopened'},{id:2,title:'Beta',event_id:9,status:'new'},{id:3,title:'No events',event_id:null,status:null},{id:4,title:'Alpha',event_id:20,status:'open'}]);
    if(i===1)assert.deepEqual(expected.rows,[]);
    for(const [name,query] of Object.entries(wrong))if(JSON.stringify(shape(await db.query(query)))!==JSON.stringify(expected))caught.add(name);
   }finally{await db.exec('ROLLBACK')}
  }
  assert.deepEqual([...caught].sort(),Object.keys(wrong).sort());
 }finally{await db.close()}
});

test('new SQL task saves draft, mock assessment, history and completion through backup',async()=>{
 let seen;const checker={check:async(t,q)=>(seen={t,q},{status:'Accepted',message:'mocked'}),close:async()=>{}};
 const app=createApp(':memory:',{sqlAssignmentChecker:checker});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${app.server.address().port}`;
 const req=async(path,method='GET',body)=>{const r=await fetch(base+path,{method,headers:body?{'content-type':'application/json',origin:base}:{},body:body?JSON.stringify(body):undefined});assert.ok(r.ok,`${path}: ${r.status}`);return r.json()};
 try{
  const publicTask=(await req('/api/sql-assignments')).find(x=>x.id===task.id);assert.ok(publicTask);assert.equal('cases'in publicTask,false);
  const path=`/api/sql-assignments/${task.id}`;assert.equal((await req(path+'/draft')).version,0);await req(path+'/draft','PUT',{query:alternative,version:0});
  const result=await req(path+'/check','POST',{query:alternative,confirmed:true});assert.equal(result.historySaved,true);assert.equal(result.progressSaved,true);
  assert.equal(seen.t.id,task.id);assert.equal(seen.q,alternative);
  const backup=await req('/api/backup');assert.ok(backup.data.sql_attempts.some(a=>a.assignment_id===task.id));assert.ok(backup.data.sql_assignment_drafts.some(d=>d.assignment_id===task.id));
  await req('/api/backup/import','POST',backup);const state=await req('/api/state');assert.ok(state.practiceCompletions.some(a=>a.kind==='sql'&&a.assignment_id===task.id));
  assert.equal((await req(path+'/draft')).query,alternative);
 }finally{await new Promise(r=>app.server.close(r));await app.closeLabs();app.db.close()}
});

test('real Docker SQL checker accepts equivalent query and rejects a broken query',{skip:process.env.ACADEMY_DOCKER_SQL_TEST!=='1',timeout:600000},async()=>{
 const checker=createDockerSqlAssignmentChecker({timeout:240000});try{
  const good=await checker.check(task,alternative);assert.equal(good.status,'Accepted',JSON.stringify(good));
  const bad=await checker.check(task,wrong.maxid);assert.equal(bad.status,'Wrong Answer',JSON.stringify(bad));
 }finally{await checker.close()}
});
