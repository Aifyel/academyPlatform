import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {validateCatalog} from '../scripts/validate-content.js';
import {validateSqlAssignments} from '../server/sql-assignments.js';
import {gradeLessonQuiz} from '../shared/lesson-quiz.js';
import {createApp} from '../server/app.js';
const catalog=JSON.parse(readFileSync(new URL('../content/catalog.json',import.meta.url),'utf8'));
const sqlCatalog=JSON.parse(readFileSync(new URL('../content/sql-assignments.json',import.meta.url),'utf8'));
const alternatives={
 'sql-open-priority':"SELECT id,title,priority FROM tasks WHERE priority >= 3 AND status IN ('open') ORDER BY priority DESC,id ASC",
 'sql-project-open-count':"SELECT p.id,p.name,(SELECT COUNT(*) FROM tasks t WHERE t.project_id=p.id AND t.status='open') AS open_count FROM projects p ORDER BY p.id",
 'sql-category-paid-total':"SELECT c.id,c.name,COALESCE((SELECT SUM(e.amount) FROM expenses e WHERE e.category_id=c.id AND e.paid),0) AS paid_total FROM categories c ORDER BY c.id",
 'sql-latest-task-event':"SELECT t.id,t.title,e.id AS event_id,e.status FROM tasks t LEFT JOIN LATERAL (SELECT id,status FROM task_events e WHERE e.task_id=t.id ORDER BY occurred_at DESC,id DESC LIMIT 1) e ON true ORDER BY t.id",
 'sql-category-above-average':"SELECT c.id,c.name,COALESCE(SUM(e.amount) FILTER (WHERE e.paid),0) AS paid_total FROM categories c LEFT JOIN expenses e ON e.category_id=c.id GROUP BY c.id,c.name HAVING COALESCE(SUM(e.amount) FILTER (WHERE e.paid),0) > (SELECT AVG(t.paid_total) FROM (SELECT COALESCE(SUM(e2.amount) FILTER (WHERE e2.paid),0) AS paid_total FROM categories c2 LEFT JOIN expenses e2 ON e2.category_id=c2.id GROUP BY c2.id) t) ORDER BY paid_total DESC,c.name ASC",
 'sql-project-no-open-tasks':"SELECT p.id,p.name FROM projects p LEFT JOIN tasks t ON t.project_id=p.id AND t.status='open' WHERE t.id IS NULL ORDER BY p.id ASC"
};
const wrong={
 'sql-open-priority':"SELECT id,title,priority FROM tasks WHERE status='open' ORDER BY priority DESC,id ASC",
 'sql-project-open-count':"SELECT p.id,p.name,COUNT(*) AS open_count FROM projects p LEFT JOIN tasks t ON t.project_id=p.id AND t.status='open' GROUP BY p.id,p.name ORDER BY p.id",
 'sql-category-paid-total':"SELECT c.id,c.name,COALESCE(SUM(DISTINCT e.amount),0) AS paid_total FROM categories c LEFT JOIN expenses e ON e.category_id=c.id AND e.paid GROUP BY c.id,c.name ORDER BY c.id",
 'sql-latest-task-event':"SELECT t.id,t.title,e.id AS event_id,e.status FROM tasks t LEFT JOIN task_events e ON e.task_id=t.id AND e.id=(SELECT MAX(id) FROM task_events WHERE task_id=t.id) ORDER BY t.id",
 'sql-category-above-average':"SELECT c.id,c.name,COALESCE(SUM(e.amount),0) AS paid_total FROM categories c LEFT JOIN expenses e ON e.category_id=c.id GROUP BY c.id,c.name HAVING COALESCE(SUM(e.amount),0) > (SELECT AVG(t.total) FROM (SELECT COALESCE(SUM(e2.amount),0) AS total FROM categories c2 LEFT JOIN expenses e2 ON e2.category_id=c2.id GROUP BY c2.id) t) ORDER BY paid_total DESC,c.name ASC",
 'sql-project-no-open-tasks':"SELECT p.id,p.name FROM projects p WHERE NOT EXISTS (SELECT 1 FROM tasks t WHERE t.project_id=p.id) ORDER BY p.id ASC"
};
const shape=result=>({columns:result.fields.map(f=>f.name),rows:result.rows});
test('PostgreSQL module and assignments validate and quizzes pass only with correct answers',()=>{assert.deepEqual(validateCatalog(catalog),[]);assert.deepEqual(validateSqlAssignments(sqlCatalog),[]);const module=catalog.modules.find(m=>m.id==='postgresql');assert.deepEqual(module.lessons,['pg-select','pg-joins','pg-aggregation','pg-transactions','pg-write-data','pg-schema-migrations','pg-indexes-plans','pg-optimistic-locking','pg-transactional-outbox','pg-latest-per-group']);assert.equal(sqlCatalog.assignments.length,6);for(const id of module.lessons){const l=catalog.lessons.find(l=>l.id===id),answers=l.quiz.questions.map(q=>({id:q.id,answer:q.answer}));assert.equal(gradeLessonQuiz(l.quiz,{revision:l.quiz.revision,answers}).result.passed,true);for(const a of answers)a.answer=(a.answer+1)%3;assert.equal(gradeLessonQuiz(l.quiz,{revision:l.quiz.revision,answers}).result.passed,false)}});
test('trusted reference queries and independent alternatives agree in PGlite; common mistakes differ',async()=>{
 const db=new PGlite();try{await db.waitReady;for(const task of sqlCatalog.assignments){let rejectsMistake=false;for(const fixture of task.cases){await db.exec('BEGIN');try{await db.exec(fixture.setup);const expected=shape(await db.query(fixture.expected)),actual=shape(await db.query(alternatives[task.id])),bad=shape(await db.query(wrong[task.id]));assert.deepEqual(actual,expected,task.id);const lessonId={'sql-open-priority':'pg-select','sql-project-open-count':'pg-joins','sql-category-paid-total':'pg-aggregation','sql-latest-task-event':'pg-latest-per-group','sql-category-above-average':'pg-aggregation','sql-project-no-open-tasks':'pg-joins'}[task.id];const example=catalog.lessons.find(l=>l.id===lessonId).content.blocks.find(b=>b.type==='code');assert.ok(example);assert.ok((await db.query(example.text)).fields.length);if(JSON.stringify(bad)!==JSON.stringify(expected))rejectsMistake=true}finally{await db.exec('ROLLBACK')}}assert.equal(rejectsMistake,true,task.id)}}finally{await db.close()}
});
test('public assignment API hides fixtures and saves real assignment draft in backup',async()=>{const app=createApp(':memory:');await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${app.server.address().port}`;try{const list=await(await fetch(base+'/api/sql-assignments')).json();assert.equal(list.length,6);assert.ok(list.every(x=>!('cases' in x)));const path='/api/sql-assignments/sql-open-priority/draft';const first=await(await fetch(base+path)).json();assert.equal(first.version,0);const result=await fetch(base+path,{method:'PUT',headers:{origin:base,'content-type':'application/json'},body:JSON.stringify({query:alternatives['sql-open-priority'],version:0})});assert.equal(result.status,200);const backup=await(await fetch(base+'/api/backup')).json();assert.ok(backup.data.sql_assignment_drafts.some(d=>d.assignment_id==='sql-open-priority'));}finally{await new Promise(r=>app.server.close(r));await app.closeLabs();app.db.close()}});

test('all SQL examples in the deepened PostgreSQL lessons execute on their assignment data',async()=>{
 const links={'pg-select':'sql-open-priority','pg-joins':'sql-project-open-count','pg-aggregation':'sql-category-paid-total'};
 const db=new PGlite();try{await db.waitReady;for(const [lessonId,taskId] of Object.entries(links)){const lesson=catalog.lessons.find(l=>l.id===lessonId),fixture=sqlCatalog.assignments.find(a=>a.id===taskId).cases[0];const sqlBlocks=lesson.content.blocks.filter(b=>b.type==='code'&&b.language==='sql');assert.ok(sqlBlocks.length>=2,lessonId);await db.exec('BEGIN');try{await db.exec(fixture.setup);for(const block of sqlBlocks){const r=await db.query(block.text);assert.ok(r.fields.length>=1,lessonId)}}finally{await db.exec('ROLLBACK')}}}finally{await db.close()}
});
