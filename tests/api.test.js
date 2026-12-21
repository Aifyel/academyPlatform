import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server/app.js';
import {createExamAutosave} from '../src/examAutosave.js';
import {request as httpRequest} from 'node:http';
import {validateLessonContent} from '../shared/lesson-content.js';

async function setup(path=':memory:',options={}) { const app=createApp(path,options); await new Promise(r=>app.server.listen(0,'127.0.0.1',r)); const base=`http://127.0.0.1:${app.server.address().port}`;return {...app,base,close:async()=>{await new Promise(r=>app.server.close(r));app.db.close()}}; }
async function request(base,path,method='GET',body) {const r=await fetch(base+path,{method,headers:body?{'content-type':'application/json'}:{},body:body?JSON.stringify(body):undefined});return {status:r.status,data:await r.json()};}
async function putNote(base,id,text){const current=await request(base,'/api/notes/'+id);return request(base,'/api/notes/'+id,'PUT',{text,expectedUpdated:current.data.updated})}
test('catalogue has unique references and valid questions, without exposed answers',async()=>{const app=await setup();try{const {data}=await request(app.base,'/api/catalog');const ids=data.lessons.map(x=>x.id);assert.equal(new Set(ids).size,ids.length);for(const m of data.modules){for(const id of m.lessons)assert.ok(ids.includes(id))}for(const l of data.lessons){if(l.content===undefined)assert.ok(l.theory&&l.example&&l.backend&&l.mistake);else assert.deepEqual(validateLessonContent(l.content,new Set(ids)),[]);assert.ok(l.question.options.length>1);assert.equal(l.question.answer,undefined)}}finally{await app.close()}});
test('quiz validation, progress and review schedule are idempotent',async()=>{const catalog=JSON.parse(readFileSync(new URL('../content/catalog.json',import.meta.url),'utf8'));delete catalog.lessons.find(l=>l.id==='functions').quiz;const app=await setup(':memory:',{catalog});try{assert.equal((await request(app.base,'/api/lessons/functions/quiz','POST',{answer:10})).status,400);let q=await request(app.base,'/api/lessons/functions/quiz','POST',{answer:1});assert.equal(q.data.correct,false);q=await request(app.base,'/api/lessons/functions/quiz','POST',{answer:0});assert.equal(q.data.correct,true);await request(app.base,'/api/lessons/functions/complete','POST',{});await request(app.base,'/api/lessons/functions/complete','POST',{});let state=(await request(app.base,'/api/state')).data;assert.equal(state.progress.length,1);assert.equal(state.progress[0].quiz_passed,1);assert.equal(state.reviews.length,1);app.db.prepare("UPDATE reviews SET due='2020-01-01T00:00:00.000Z' WHERE lesson='functions'").run();await request(app.base,'/api/reviews/functions','POST',{remembered:true,expectedDue:'2020-01-01T00:00:00.000Z',expectedInterval:0,expectedRevision:0});state=(await request(app.base,'/api/state')).data;assert.equal(state.reviews[0].interval_index,1);app.db.prepare("UPDATE reviews SET due='2020-01-01T00:00:00.000Z' WHERE lesson='functions'").run();await request(app.base,'/api/reviews/functions','POST',{remembered:false,expectedDue:'2020-01-01T00:00:00.000Z',expectedInterval:1,expectedRevision:1});state=(await request(app.base,'/api/state')).data;assert.equal(state.reviews[0].interval_index,0)}finally{await app.close()}});
test('draft survives restart and detects stale versions',async()=>{const dir=mkdtempSync(join(tmpdir(),'academy-test-'));const path=join(dir,'data.db');let app=await setup(path);try{let result=await request(app.base,'/api/drafts/sum-positive','PUT',{code:'package solution',version:0});assert.equal(result.data.version,1);result=await request(app.base,'/api/drafts/sum-positive','PUT',{code:'stale',version:0});assert.equal(result.status,409);await app.close();app=await setup(path);let state=(await request(app.base,'/api/state')).data;assert.equal(state.drafts[0].code,'package solution');assert.equal(state.drafts[0].version,1);result=await request(app.base,'/api/drafts/sum-positive','PUT',{code:'new',version:1});assert.equal(result.data.version,2)}finally{await app.close();rmSync(dir,{recursive:true,force:true})}});
test('notes, bookmarks and settings persist',async()=>{const app=await setup();try{await putNote(app.base,'slices','Общая память');await request(app.base,'/api/bookmarks/slices','POST',{});await request(app.base,'/api/settings/theme','PUT',{value:'light'});const s=(await request(app.base,'/api/state')).data;assert.equal(s.notes[0].text,'Общая память');assert.equal(s.bookmarks[0].lesson,'slices');assert.equal(s.settings[0].value,'light');await request(app.base,'/api/bookmarks/slices','POST',{});assert.equal((await request(app.base,'/api/state')).data.bookmarks.length,0)}finally{await app.close()}});
test('runner unavailable and cross-origin write rejected',async()=>{const app=await setup();try{assert.equal((await request(app.base,'/api/runner')).data.available,false);const r=await fetch(app.base+'/api/lessons/functions/complete',{method:'POST',headers:{origin:'https://evil.example','content-type':'application/json'},body:'{}'});assert.equal(r.status,403);assert.equal((await request(app.base,'/api/unknown')).status,404)}finally{await app.close()}});
test('backup round-trip restores persisted data and malformed import leaves data intact',async()=>{const app=await setup();try{
 await putNote(app.base,'slices','Сохранить');await request(app.base,'/api/lessons/slices/complete','POST',{});
 const snapshot=(await request(app.base,'/api/backup')).data;assert.equal(snapshot.format,'go-backend-academy');assert.equal(snapshot.data.notes[0].text,'Сохранить');
 await putNote(app.base,'slices','Изменено');
 const invalid=structuredClone(snapshot);invalid.data.reviews[0].interval_index=99;
 assert.equal((await request(app.base,'/api/backup/import','POST',invalid)).status,400);
 assert.equal((await request(app.base,'/api/state')).data.notes[0].text,'Изменено');
 assert.equal((await request(app.base,'/api/backup/import','POST',snapshot)).status,200);
 const restored=(await request(app.base,'/api/state')).data;assert.equal(restored.notes[0].text,'Сохранить');assert.equal(restored.progress[0].lesson,'slices');assert.equal(restored.reviews.length,1);
}finally{await app.close()}});
test('backup rejects duplicate IDs, unknown lessons and future formats',async()=>{const app=await setup();try{
 const snapshot=(await request(app.base,'/api/backup')).data;
 for(const mutate of [s=>s.version=19,s=>s.data.bookmarks=[{lesson:'missing'}],s=>s.data.bookmarks=[{lesson:'slices'},{lesson:'slices'}]]){const invalid=structuredClone(snapshot);mutate(invalid);assert.equal((await request(app.base,'/api/backup/import','POST',invalid)).status,400)}
}finally{await app.close()}});
test('simultaneous draft updates with same version cannot overwrite each other',async()=>{const dir=mkdtempSync(join(tmpdir(),'academy-cas-'));const path=join(dir,'data.db');const a=await setup(path),b=await setup(path);try{
 const results=await Promise.all([request(a.base,'/api/drafts/sum-positive','PUT',{code:'first',version:0}),request(b.base,'/api/drafts/sum-positive','PUT',{code:'second',version:0})]);
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);const saved=(await request(a.base,'/api/state')).data.drafts[0];assert.ok(['first','second'].includes(saved.code));assert.equal(saved.version,1);
}finally{await a.close();await b.close();rmSync(dir,{recursive:true,force:true})}});
test('runner API enforces local origin and proxy denial; stores only real attempts',async()=>{
 let called=0;const runner={status:async()=>({available:true}),run:async()=>{called++;return {status:'Accepted',message:'ok',output:'passed',tests:[{name:'TestX',status:'pass'}]}}};
 const app=await setup(':memory:',{runner});try{
  const url=app.base+'/api/exercises/sum-positive/run';const send=(headers)=>fetch(url,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify({code:'package solution',mode:'full'})});
  assert.equal((await send({})).status,403);assert.equal((await send({origin:app.base,'x-academy-development-proxy':'1'})).status,403);assert.equal(called,0);
  const response=await send({origin:app.base});assert.equal(response.status,200);assert.equal((await response.json()).status,'Accepted');assert.equal(called,1);
  const attempts=(await request(app.base,'/api/exercises/sum-positive/attempts')).data;assert.equal(attempts.length,1);assert.equal(attempts[0].status,'Accepted');
  const detail=(await request(app.base,`/api/exercises/sum-positive/attempts/${attempts[0].id}`)).data;assert.equal(detail.code,'package solution');
  assert.equal((await request(app.base,'/api/state')).data.solved.length,1);
  const snapshot=(await request(app.base,'/api/backup')).data;assert.equal(snapshot.data.exercise_attempts.length,1);
 }finally{await app.close()}
});
test('legacy version 1 backup imports with empty attempt history',async()=>{const app=await setup();try{
 await putNote(app.base,'slices','legacy');const backup=(await request(app.base,'/api/backup')).data;backup.version=1;delete backup.data.exercise_attempts;
 await putNote(app.base,'slices','changed');
 assert.equal((await request(app.base,'/api/backup/import','POST',backup)).status,200);
 assert.equal((await request(app.base,'/api/state')).data.notes[0].text,'legacy');
}finally{await app.close()}});
test('design diagrams use versioned updates and are included in backups',async()=>{const app=await setup();try{
 const diagram={nodes:[{id:'a',type:'Client',label:'Client',description:'',x:20,y:30},{id:'b',type:'Go Service',label:'API',description:'',x:200,y:30}],edges:[{from:'a',to:'b'}]};
 const created=await request(app.base,'/api/designs','POST',{title:'Test',diagram});assert.equal(created.status,201);const id=created.data.id;
 const loaded=(await request(app.base,'/api/designs/'+id)).data;assert.deepEqual(loaded.diagram,diagram);
 assert.equal((await request(app.base,'/api/designs/'+id,'PUT',{title:'Changed',diagram,version:1})).status,200);
 assert.equal((await request(app.base,'/api/designs/'+id,'PUT',{title:'Stale',diagram,version:1})).status,409);
 const backup=(await request(app.base,'/api/backup')).data;assert.equal(backup.version,18);assert.equal(backup.data.design_solutions.length,1);
 assert.equal((await request(app.base,'/api/designs/'+id,'DELETE',{version:1})).status,409);
 assert.equal((await request(app.base,'/api/designs/'+id,'DELETE',{version:2})).status,200);
 assert.equal((await request(app.base,'/api/backup/import','POST',backup)).status,200);
 assert.equal((await request(app.base,'/api/designs/'+id)).data.title,'Changed');
 const invalid=structuredClone(backup);invalid.data.design_solutions[0].diagram='{"nodes":[],"edges":[{"from":"missing","to":"missing"}]}';
 assert.equal((await request(app.base,'/api/backup/import','POST',invalid)).status,400);assert.equal((await request(app.base,'/api/designs/'+id)).status,200);
}finally{await app.close()}});
test('playground draft uses optimistic locking and is included in backup',async()=>{const app=await setup();try{
 assert.equal((await request(app.base,'/api/playground/draft')).data.version,0);
 assert.equal((await request(app.base,'/api/playground/draft','PUT',{code:'package main',version:0})).data.version,1);
 assert.equal((await request(app.base,'/api/playground/draft','PUT',{code:'stale',version:0})).status,409);
 const backup=(await request(app.base,'/api/backup')).data;assert.ok(backup.data.drafts.some(d=>d.exercise==='playground'));
 assert.equal((await request(app.base,'/api/backup/import','POST',backup)).status,200);assert.equal((await request(app.base,'/api/playground/draft')).data.code,'package main');
}finally{await app.close()}});
test('SQL playground executes queries in a separate in-memory database',async()=>{const app=await setup();try{
 const result=await request(app.base,'/api/sql/run','POST',{query:"SELECT u.name, o.total FROM users u JOIN orders o ON o.user_id=u.id WHERE o.status='paid' ORDER BY o.total DESC"});assert.equal(result.status,200);assert.equal(result.data.rows.length,3);assert.deepEqual(result.data.columns,['name','total']);
 assert.equal((await request(app.base,'/api/sql/run','POST',{query:'SELECT * FROM notes'})).status,400);
 assert.equal((await request(app.base,'/api/sql/run','POST',{query:'ATTACH DATABASE "/tmp/test" AS x'})).status,400);
 assert.equal((await request(app.base,'/api/sql/run','POST',{query:'SELECT 1; SELECT 2'})).status,400);
 assert.equal((await request(app.base,'/api/sql/run','POST',{query:'WITH x AS (SELECT 1) DELETE FROM users RETURNING id'})).status,400);
 const cells=await request(app.base,'/api/sql/run','POST',{query:"SELECT printf('%05000d', 1)"});assert.equal(cells.status,200);assert.equal(cells.data.cellsTruncated,true);
}finally{await app.close()}});
test('local service refuses non-loopback Host names',async()=>{const app=await setup();try{
 const normal=await fetch(app.base+'/api/health');assert.equal((await normal.json()).name,'go-backend-academy');
 const bad=await new Promise((resolve,reject)=>{const req=httpRequest(app.base+'/api/state',{headers:{host:'attacker.example'}},res=>{res.resume();resolve(res.statusCode)});req.on('error',reject);req.end()});assert.equal(bad,403);
 const invalidOrigin=await fetch(app.base+'/api/lessons/functions/complete',{method:'POST',headers:{'content-type':'application/json',origin:'not-a-url'},body:'{}'});assert.equal(invalidOrigin.status,403);
}finally{await app.close()}});
test('image download requires confirmation, loopback origin and no dev proxy',async()=>{let calls=0;const runner={prepareImage:async()=>{calls++;return {available:true}},status:async()=>({available:false})};const app=await setup(':memory:',{runner});try{
 const send=(body,headers={})=>fetch(app.base+'/api/runner/image',{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)});
 assert.equal((await send({confirmed:true})).status,403);assert.equal((await send({confirmed:true},{origin:app.base,'x-academy-development-proxy':'1'})).status,403);assert.equal((await send({confirmed:false},{origin:app.base})).status,400);assert.equal(calls,0);
 assert.equal((await send({confirmed:true},{origin:app.base})).status,200);assert.equal(calls,1);
}finally{await app.close()}});
test('daily plan validates, persists with version conflicts and survives backup',async()=>{const dir=mkdtempSync(join(tmpdir(),'academy-plan-'));const file=join(dir,'academy.db');let app=await setup(file);try{
 const date='2026-12-19',path='/api/daily-plans/'+date;
 const items=[{id:'lesson-functions',kind:'lesson',lesson:'functions',minutes:15,done:false},{id:'review-slices',kind:'review',lesson:'slices',minutes:5,done:true}];
 assert.equal((await request(app.base,path)).data.version,0);
 assert.equal((await request(app.base,path,'PUT',{minutes:20,items,version:0})).data.version,1);
 assert.equal((await request(app.base,path,'PUT',{minutes:30,items,version:0})).status,409);
 assert.equal((await request(app.base,path,'PUT',{minutes:30,items,version:Number.MAX_SAFE_INTEGER})).status,400);
 assert.equal((await request(app.base,'/api/state')).data.settings.find(x=>x.key==='dailyMinutes').value,'20');
 assert.equal((await request(app.base,'/api/daily-plans/2026-02-30')).status,400);
 assert.equal((await request(app.base,path,'PUT',{minutes:10,items,version:1})).status,400);
 assert.equal((await request(app.base,path,'PUT',{minutes:30,items:[...items,items[0]],version:1})).status,400);
 const snapshot=(await request(app.base,'/api/backup')).data;assert.equal(snapshot.data.daily_plans.length,1);
 await app.close();app=await setup(file);let loaded=(await request(app.base,path)).data;assert.deepEqual(loaded.items,items);assert.equal(loaded.version,1);
 assert.equal((await request(app.base,path,'PUT',{minutes:30,items:[],version:1})).status,200);
 assert.equal((await request(app.base,'/api/backup/import','POST',snapshot)).status,200);
 loaded=(await request(app.base,path)).data;assert.deepEqual(loaded.items,items);assert.equal(loaded.version,1);
}finally{await app.close();rmSync(dir,{recursive:true,force:true})}});
test('v3 backup imports without daily plans',async()=>{const app=await setup();try{const snapshot=(await request(app.base,'/api/backup')).data;snapshot.version=3;delete snapshot.data.daily_plans;assert.equal((await request(app.base,'/api/backup/import','POST',snapshot)).status,200)}finally{await app.close()}});
test('module diagnostic validates complete answers, saves results without changing progress',async()=>{const app=await setup();try{
 const catalog=(await request(app.base,'/api/catalog')).data;const module=catalog.modules[0];const questions=module.lessons.map(id=>catalog.lessons.find(l=>l.id===id));
 for(const body of [{module:'unknown',answers:[]},{module:module.id,answers:[]},{module:module.id,answers:questions.map(()=>99)},{module:module.id,answers:questions.map(()=>null)}])assert.equal((await request(app.base,'/api/diagnostic','POST',body)).status,400);
 const before=(await request(app.base,'/api/backup')).data.data;
 const result=await request(app.base,'/api/diagnostic','POST',{module:module.id,answers:questions.map(()=>0)});
 assert.equal(result.status,200);assert.equal(result.data.results[0].correct,true);assert.equal(result.data.total,questions.length);assert.equal(result.data.correct,result.data.results.filter(r=>r.correct).length);assert.deepEqual(result.data.results.map(r=>r.lesson),module.lessons);assert.ok(result.data.results.every(r=>typeof r.explanation==='string'));
 const after=(await request(app.base,'/api/backup')).data.data;assert.equal(after.diagnostic_attempts.length,1);delete after.diagnostic_attempts;delete before.diagnostic_attempts;assert.deepEqual(after,before);
}finally{await app.close()}});
test('self-check history survives restart, deletion and backup restores, old backups import',async()=>{const dir=mkdtempSync(join(tmpdir(),'academy-diagnostic-'));const file=join(dir,'academy.db');let app=await setup(file);try{
 const c=(await request(app.base,'/api/catalog')).data;const m=c.modules[0];const answer=m.lessons.map(()=>0);
 const submitted=await request(app.base,'/api/diagnostic','POST',{module:m.id,answers:answer});assert.equal(submitted.status,200);
 const snapshot=(await request(app.base,'/api/backup')).data;assert.equal(snapshot.version,18);assert.equal(snapshot.data.diagnostic_attempts.length,1);
 const invalid=structuredClone(snapshot);invalid.data.diagnostic_attempts[0].snapshot=JSON.stringify({moduleTitle:'x',results:[{lesson:'functions',title:'x',correct:'yes',explanation:'x'}]});
 assert.equal((await request(app.base,'/api/backup/import','POST',invalid)).status,400);
 await app.close();app=await setup(file);let rows=(await request(app.base,'/api/diagnostic/attempts')).data;assert.equal(rows.length,1);assert.equal(rows[0].id,submitted.data.id);assert.equal(rows[0].snapshot.results[0].correct,true);
 assert.equal((await request(app.base,'/api/diagnostic/attempts/'+rows[0].id,'DELETE',{})).status,200);assert.equal((await request(app.base,'/api/diagnostic/attempts/'+rows[0].id,'DELETE',{})).status,404);
 assert.equal((await request(app.base,'/api/backup/import','POST',snapshot)).status,200);assert.equal((await request(app.base,'/api/diagnostic/attempts')).data.length,1);
 const old=structuredClone(snapshot);old.version=4;delete old.data.diagnostic_attempts;assert.equal((await request(app.base,'/api/backup/import','POST',old)).status,200);assert.equal((await request(app.base,'/api/diagnostic/attempts')).data.length,0);
}finally{await app.close();rmSync(dir,{recursive:true,force:true})}});
test('review rejects premature and stale responses, concurrent submissions advance only once',async()=>{const dir=mkdtempSync(join(tmpdir(),'academy-review-'));const file=join(dir,'data.db');const a=await setup(file),b=await setup(file);try{
 await request(a.base,'/api/lessons/functions/complete','POST',{});let review=(await request(a.base,'/api/state')).data.reviews[0];
 const current={remembered:true,expectedDue:review.due,expectedInterval:review.interval_index,expectedRevision:review.revision};
 assert.equal((await request(a.base,'/api/reviews/functions','POST',current)).status,409);
 assert.equal((await request(a.base,'/api/reviews/functions','POST',{remembered:true})).status,400);
 assert.equal((await request(a.base,'/api/reviews/functions','POST',{...current,expectedInterval:7})).status,400);
 const old='2020-01-01T00:00:00.000Z';a.db.prepare('UPDATE reviews SET due=? WHERE lesson=?').run(old,'functions');
 const payload={remembered:true,expectedDue:old,expectedInterval:0,expectedRevision:0};
 const results=await Promise.all([request(a.base,'/api/reviews/functions','POST',payload),request(b.base,'/api/reviews/functions','POST',payload)]);
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);review=(await request(a.base,'/api/state')).data.reviews[0];assert.equal(review.interval_index,1);assert.ok(Date.parse(review.due)>Date.now()+2*86400000);
 assert.equal((await request(a.base,'/api/reviews/functions','POST',{...payload,remembered:false})).status,409);
 assert.equal((await request(a.base,'/api/reviews/missing','POST',payload)).status,404);
}finally{await a.close();await b.close();rmSync(dir,{recursive:true,force:true})}});
test('trial exams hide answer keys in API, validate submissions and do not affect stored progress',async()=>{const app=await setup();try{
 const list=await request(app.base,'/api/exams');assert.equal(list.status,200);assert.ok(list.data.length);const entry=list.data[0];assert.equal(entry.questions,undefined);
 const q=await request(app.base,'/api/exams/'+entry.id);assert.equal(q.status,200);assert.equal(q.data.questions.length,entry.questionCount);assert.ok(q.data.questions.every(x=>x.answer===undefined&&x.explanation===undefined));
 assert.equal((await request(app.base,'/api/exams/unknown')).status,404);
 const answers=q.data.questions.map(x=>({id:x.id,answer:0}));const snapshot=(await request(app.base,'/api/backup')).data.data;
 assert.equal((await request(app.base,`/api/exams/${entry.id}/submit`,'POST',{revision:entry.revision+1,answers})).status,409);
 assert.equal((await request(app.base,`/api/exams/${entry.id}/submit`,'POST',{revision:entry.revision,answers:answers.slice(1)})).status,400);
 assert.equal((await request(app.base,`/api/exams/${entry.id}/submit`,'POST',{revision:entry.revision,answers:answers.map(x=>({...x,answer:99}))})).status,400);
 const result=await request(app.base,`/api/exams/${entry.id}/submit`,'POST',{revision:entry.revision,answers});assert.equal(result.status,200);assert.equal(result.data.total,answers.length);assert.equal(result.data.correct,result.data.results.filter(r=>r.correct).length);assert.ok(result.data.results.every(r=>r.explanation));
 assert.deepEqual((await request(app.base,'/api/backup')).data.data,snapshot);
}finally{await app.close()}});
test('exam sessions persist, protect concurrent edits, finish once and restore from backups',async()=>{const dir=mkdtempSync(join(tmpdir(),'academy-exam-'));const file=join(dir,'data.db');let a=await setup(file);let b;try{
 const exam=(await request(a.base,'/api/exams')).data[0];let res=await request(a.base,'/api/exam-sessions','POST',{examId:exam.id});assert.equal(res.status,201);let session=res.data,id=session.id;assert.equal(session.status,'active');assert.equal(session.version,1);assert.ok(session.answers.every(x=>x===null));assert.ok(session.exam.questions.every(q=>q.answer===undefined&&q.explanation===undefined));
 const answers=session.answers.map((_,i)=>i===0?0:null);res=await request(a.base,'/api/exam-sessions/'+id,'PUT',{version:1,answers,finish:false});assert.equal(res.status,200);assert.equal(res.data.version,2);
 assert.equal((await request(a.base,'/api/exam-sessions/'+id,'PUT',{version:2,answers,finish:true})).status,400);
 assert.equal((await request(a.base,'/api/exam-sessions/'+id,'PUT',{version:1,answers,finish:false})).status,409);
 await a.close();a=await setup(file);session=(await request(a.base,'/api/exam-sessions/'+id)).data;assert.deepEqual(session.answers,answers);assert.equal(session.version,2);
 b=await setup(file);const full=answers.map(x=>x===null?0:x);const concurrent=await Promise.all([request(a.base,'/api/exam-sessions/'+id,'PUT',{version:2,answers:full,finish:true}),request(b.base,'/api/exam-sessions/'+id,'PUT',{version:2,answers:full,finish:true})]);assert.deepEqual(concurrent.map(r=>r.status).sort(),[200,409]);
 session=(await request(a.base,'/api/exam-sessions/'+id)).data;assert.equal(session.status,'completed');assert.equal(session.version,3);assert.equal(session.result.total,full.length);assert.equal((await request(a.base,'/api/exam-sessions/'+id,'PUT',{version:3,answers:full,finish:false})).status,409);
 const backup=(await request(a.base,'/api/backup')).data;assert.equal(backup.version,18);assert.equal(backup.data.exam_sessions.length,1);
 const invalid=structuredClone(backup);invalid.data.exam_sessions[0].answers='[100]';assert.equal((await request(a.base,'/api/backup/import','POST',invalid)).status,400);assert.equal((await request(a.base,'/api/exam-sessions/'+id)).status,200);
 assert.equal((await request(a.base,'/api/exam-sessions/'+id,'DELETE',{version:2})).status,409);assert.equal((await request(a.base,'/api/exam-sessions/'+id,'DELETE',{version:3})).status,200);
 assert.equal((await request(a.base,'/api/backup/import','POST',backup)).status,200);assert.equal((await request(a.base,'/api/exam-sessions/'+id)).data.result.correct,session.result.correct);
 const old=structuredClone(backup);old.version=5;delete old.data.exam_sessions;assert.equal((await request(a.base,'/api/backup/import','POST',old)).status,200);assert.equal((await request(a.base,'/api/exam-sessions')).data.length,0);
}finally{if(b)await b.close();await a.close();rmSync(dir,{recursive:true,force:true})}});
test('unfinished exam session is restored with saved answers',async()=>{const app=await setup();try{
 const exam=(await request(app.base,'/api/exams')).data[0];const start=(await request(app.base,'/api/exam-sessions','POST',{examId:exam.id})).data;
 const answers=start.answers.map((_,i)=>i===0?1:null);assert.equal((await request(app.base,'/api/exam-sessions/'+start.id,'PUT',{version:1,answers,finish:false})).status,200);
 const backup=(await request(app.base,'/api/backup')).data;assert.equal((await request(app.base,'/api/exam-sessions/'+start.id,'DELETE',{version:2})).status,200);
 assert.equal((await request(app.base,'/api/backup/import','POST',backup)).status,200);const restored=(await request(app.base,'/api/exam-sessions/'+start.id)).data;assert.equal(restored.status,'active');assert.deepEqual(restored.answers,answers);
}finally{await app.close()}});
test('notes reject stale writes across connections and remain compatible with backups',async()=>{const dir=mkdtempSync(join(tmpdir(),'academy-notes-'));const file=join(dir,'data.db');let a=await setup(file),b=await setup(file);try{
 const path='/api/notes/slices';assert.equal((await request(a.base,path)).data.updated,null);
 assert.equal((await request(a.base,path,'PUT',{text:'missing version'})).status,400);
 const created=await request(a.base,path,'PUT',{text:'first',expectedUpdated:null});assert.equal(created.status,200);
 assert.equal((await request(b.base,path,'PUT',{text:'stale create',expectedUpdated:null})).status,409);
 const version=created.data.updated;
 const concurrent=await Promise.all([request(a.base,path,'PUT',{text:'A',expectedUpdated:version}),request(b.base,path,'PUT',{text:'B',expectedUpdated:version})]);assert.deepEqual(concurrent.map(r=>r.status).sort(),[200,409]);
 let note=(await request(a.base,path)).data;assert.ok(['A','B'].includes(note.text));assert.notEqual(note.updated,version);
 const saved=await request(a.base,path,'PUT',{text:'next',expectedUpdated:note.updated});assert.equal(saved.status,200);assert.notEqual(saved.data.updated,note.updated);
 const backup=(await request(a.base,'/api/backup')).data;assert.equal((await request(a.base,path,'PUT',{text:'later',expectedUpdated:saved.data.updated})).status,200);
 assert.equal((await request(a.base,'/api/backup/import','POST',backup)).status,200);note=(await request(a.base,path)).data;assert.equal(note.text,'next');assert.equal(note.updated,saved.data.updated);
 assert.equal((await request(a.base,path,'PUT',{text:'x'.repeat(100001),expectedUpdated:note.updated})).status,400);
}finally{await a.close();await b.close();rmSync(dir,{recursive:true,force:true})}});
test('notes accept maximum escaped content and fragmented UTF-8',async()=>{const app=await setup();try{
 const long='\n'.repeat(100000);let r=await request(app.base,'/api/notes/slices','PUT',{text:long,expectedUpdated:null});assert.equal(r.status,200);assert.equal((await request(app.base,'/api/notes/slices')).data.text,long);
 const payload=Buffer.from(JSON.stringify({text:'Привет 🌍',expectedUpdated:r.data.updated}));const start=payload.indexOf(Buffer.from('🌍'));
 const result=await new Promise((resolve,reject)=>{const req=httpRequest(app.base+'/api/notes/slices',{method:'PUT',headers:{'content-type':'application/json'}},res=>{let text='';res.on('data',s=>text+=s);res.on('end',()=>resolve({status:res.statusCode,data:JSON.parse(text)}))});req.on('error',reject);req.write(payload.subarray(0,start+1));setImmediate(()=>{req.write(payload.subarray(start+1,start+3));setImmediate(()=>req.end(payload.subarray(start+3)))})});
 assert.equal(result.status,200);assert.equal((await request(app.base,'/api/notes/slices')).data.text,'Привет 🌍');
}finally{await app.close()}});
test('exercise draft read, validation and optimistic writes protect saved code',async()=>{const dir=mkdtempSync(join(tmpdir(),'academy-draft-'));const file=join(dir,'db.sqlite');let a=await setup(file),b=await setup(file);try{
 const path='/api/drafts/sum-positive';let draft=(await request(a.base,path)).data;assert.equal(draft.code,null);assert.equal(draft.version,0);
 assert.equal((await request(a.base,'/api/drafts/no-such-exercise')).status,404);
 const first=await request(a.base,path,'PUT',{code:'package solution\n',version:0});assert.equal(first.status,200);assert.equal(first.data.version,1);
 const races=await Promise.all([request(a.base,path,'PUT',{code:'one',version:1}),request(b.base,path,'PUT',{code:'two',version:1})]);assert.deepEqual(races.map(r=>r.status).sort(),[200,409]);
 draft=(await request(a.base,path)).data;assert.ok(['one','two'].includes(draft.code));assert.equal(draft.version,2);
 for(const body of [{code:'x'.repeat(100001),version:2},{code:'x',version:Number.MAX_SAFE_INTEGER},{code:'x',version:0.5},{code:null,version:2}])assert.equal((await request(a.base,path,'PUT',body)).status,400);
 const escaped='\n'.repeat(100000);const r=await request(a.base,path,'PUT',{code:escaped,version:2});assert.equal(r.status,200);assert.equal((await request(a.base,path)).data.code,escaped);
 const backup=(await request(a.base,'/api/backup')).data;assert.ok(backup.data.drafts.some(d=>d.exercise==='sum-positive'&&d.version===3));
 await a.close();a=await setup(file);assert.equal((await request(a.base,path)).data.code,escaped);
}finally{await a.close();await b.close();rmSync(dir,{recursive:true,force:true})}});
test('large UTF-8 JSON backup exports and imports without changing bytes',async()=>{const app=await setup();try{
 const insert=app.db.prepare('INSERT INTO exercise_attempts(exercise,code,mode,status,output,created) VALUES(?,?,?,?,?,?)');
 for(let i=0;i<70;i++)insert.run('sum-positive','package solution','full','Wrong Answer','Ж'.repeat(45000)+' '+i,'2026-01-01T00:00:00.000Z');
 const response=await fetch(app.base+'/api/backup');assert.equal(response.status,200);const json=await response.text();assert.ok(Buffer.byteLength(json)>5000000);
 app.db.exec('DELETE FROM exercise_attempts');const restored=await fetch(app.base+'/api/backup/import',{method:'POST',headers:{'content-type':'application/json'},body:json});assert.equal(restored.status,200);assert.equal(app.db.prepare('SELECT count(*) AS n FROM exercise_attempts').get().n,70);assert.equal(app.db.prepare('SELECT output FROM exercise_attempts WHERE id=1').get().output,'Ж'.repeat(45000)+' 0');
}finally{await app.close()}});
test('backup size is enforced in bytes and invalid UTF-8 is rejected',async()=>{const app=await setup(':memory:',{backupMaxBytes:640});try{
 const good=await fetch(app.base+'/api/backup');assert.equal(good.status,200);const body=await good.text();assert.ok(Buffer.byteLength(body)<=640);
 const bom=await fetch(app.base+'/api/backup/import',{method:'POST',headers:{'content-type':'application/json'},body:'\ufeff'+body});assert.equal(bom.status,200);
 const tooLarge=await fetch(app.base+'/api/backup/import',{method:'POST',headers:{'content-type':'application/json'},body:'Ж'.repeat(321)});assert.equal(tooLarge.status,413);
 const invalid=await fetch(app.base+'/api/backup/import',{method:'POST',headers:{'content-type':'application/json'},body:Buffer.from([0x7b,0x22,0xff,0x22,0x3a,0x31,0x7d])});assert.equal(invalid.status,400);
 app.db.prepare("INSERT INTO notes VALUES('slices',?,?)").run('Ж'.repeat(400),'2026-01-01T00:00:00.000Z');
 const tooBig=await fetch(app.base+'/api/backup');assert.equal(tooBig.status,422);assert.match((await tooBig.json()).error,/папку данных/);assert.equal(app.db.prepare('SELECT length(text) AS n FROM notes').get().n,400);
}finally{await app.close()}});
test('export refuses non-restorable records instead of providing a misleading backup',async()=>{const app=await setup();try{
 app.db.prepare('INSERT INTO notes VALUES(?,?,?)').run('slices','x'.repeat(100001),'2026-01-01T00:00:00.000Z');
 const r=await request(app.base,'/api/backup');assert.equal(r.status,422);assert.match(r.data.error,/Некорректная заметка/);assert.equal(app.db.prepare('SELECT length(text) AS n FROM notes').get().n,100001);
}finally{await app.close()}});
test('playground drafts reject conflicting writes and accept valid maximum-sized escaped code',async()=>{const dir=mkdtempSync(join(tmpdir(),'academy-playground-'));const file=join(dir,'data.db');let a=await setup(file),b=await setup(file);try{
 const path='/api/playground/draft';assert.deepEqual((await request(a.base,path)).data,{code:null,version:0});
 assert.equal((await request(a.base,path,'PUT',{code:'first',version:0})).data.version,1);
 const race=await Promise.all([request(a.base,path,'PUT',{code:'one',version:1}),request(b.base,path,'PUT',{code:'two',version:1})]);assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
 const current=(await request(a.base,path)).data;assert.ok(['one','two'].includes(current.code));assert.equal(current.version,2);
 assert.equal((await request(a.base,path,'PUT',{code:'x',version:Number.MAX_SAFE_INTEGER})).status,400);
 const large='\n'.repeat(100000);assert.equal((await request(a.base,path,'PUT',{code:large,version:2})).status,200);
 assert.equal((await request(a.base,path,'PUT',{code:large+'x',version:3})).status,400);
 await a.close();a=await setup(file);assert.equal((await request(a.base,path)).data.code,large);
 const snapshot=(await request(a.base,'/api/backup')).data;assert.ok(snapshot.data.drafts.some(x=>x.exercise==='playground'&&x.code===large));
}finally{await a.close();await b.close();rmSync(dir,{recursive:true,force:true})}});
test('runner endpoints accept bounded escaped code only with local origin',async()=>{let calls=0;const runner={status:async()=>({available:true}),run:async()=>{calls++;return {status:'Completed',output:'ok'}}};const app=await setup(':memory:',{runner});try{
 const large='\n'.repeat(100000);const run=(path,code,mode,origin)=>fetch(app.base+path,{method:'POST',headers:{'content-type':'application/json',...(origin?{origin}:{})},body:JSON.stringify({code,mode})});
 assert.equal((await run('/api/playground/run',large,'program')).status,403);assert.equal(calls,0);
 assert.equal((await run('/api/playground/run',large,'program',app.base)).status,200);assert.equal(calls,1);
 assert.equal((await run('/api/playground/run',large+'x','program',app.base)).status,400);assert.equal(calls,1);
 assert.equal((await run('/api/exercises/sum-positive/run',large,'open',app.base)).status,200);assert.equal(calls,2);
}finally{await app.close()}});
test('design updates are atomic across connections and conflicts preserve the winner',async()=>{const dir=mkdtempSync(join(tmpdir(),'academy-design-'));const file=join(dir,'db.sqlite');const a=await setup(file),b=await setup(file);try{
 const original={nodes:[],edges:[]};const created=await request(a.base,'/api/designs','POST',{title:'Original',diagram:original});assert.equal(created.status,201);const path='/api/designs/'+created.data.id;
 const results=await Promise.all([request(a.base,path,'PUT',{title:'First',diagram:original,version:1}),request(b.base,path,'PUT',{title:'Second',diagram:original,version:1})]);assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
 const saved=(await request(a.base,path)).data;assert.ok(['First','Second'].includes(saved.title));assert.equal(saved.version,2);assert.equal((await request(a.base,path,'DELETE',{version:1})).status,409);
 assert.equal((await request(a.base,path,'PUT',{title:'Invalid version',diagram:original,version:Number.MAX_SAFE_INTEGER})).status,400);
 assert.equal((await request(a.base,'/api/designs','POST',{title:'Bad graph',diagram:{nodes:[],edges:[{from:'missing',to:'missing'}]}})).status,400);
 assert.equal((await request(a.base,path)).data.title,saved.title);
}finally{await a.close();await b.close();rmSync(dir,{recursive:true,force:true})}});

test('exam autosave uses real CAS endpoint and preserves local answers on conflict',async()=>{const app=await setup();try{
 const exam=(await request(app.base,'/api/exams')).data[0];const row=(await request(app.base,'/api/exam-sessions','POST',{examId:exam.id})).data;let state,notify;
 const waitFor=predicate=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('autosave timeout')),2000);notify=s=>{if(predicate(s)){clearTimeout(timer);notify=null;resolve(s)}}});
 const q=createExamAutosave({initial:row,onChange:s=>{state=s;notify?.(s)},write:async body=>{const r=await request(app.base,'/api/exam-sessions/'+row.id,'PUT',body);if(r.status!==200)throw new Error(r.data.error);return r.data}});
 let waiting=waitFor(s=>!s.saving&&!s.dirty&&s.session.version===2);q.edit(0,0);await waiting;assert.equal((await request(app.base,'/api/exam-sessions/'+row.id)).data.answers[0],0);
 const remote=[...state.answers];remote[1]=1;assert.equal((await request(app.base,'/api/exam-sessions/'+row.id,'PUT',{version:2,answers:remote,finish:false})).status,200);
 waiting=waitFor(s=>s.blocked&&!s.saving);q.edit(1,0);await waiting;assert.equal(state.dirty,true);assert.equal(state.answers[1],0);assert.equal((await request(app.base,'/api/exam-sessions/'+row.id)).data.answers[1],1);q.dispose();
}finally{await app.close()}});

test('self-check idempotency survives restart and backup, rejecting reused keys with different answers',async()=>{const dir=mkdtempSync(join(tmpdir(),'academy-idempotent-'));const file=join(dir,'db');let a=await setup(file),b=await setup(file);try{
 const c=(await request(a.base,'/api/catalog')).data;const m=c.modules[0];const body={module:m.id,answers:m.lessons.map(()=>0),requestId:'diag-11111111-1111-4111-8111-111111111111'};
 assert.equal((await request(a.base,'/api/diagnostic','POST',{...body,requestId:'bad'})).status,400);
 const [first,second]=await Promise.all([request(a.base,'/api/diagnostic','POST',body),request(b.base,'/api/diagnostic','POST',body)]);
 assert.equal(first.status,200);assert.equal(second.status,200);assert.deepEqual(first.data,second.data);assert.equal(first.data.requestAnswers,undefined);
 const changed={...body,answers:[...body.answers]};changed.answers[0]=1;
 assert.equal((await request(a.base,'/api/diagnostic','POST',changed)).status,409);
 assert.equal((await request(a.base,'/api/diagnostic','POST',{...body,module:c.modules[1].id})).status,409);
 let history=(await request(a.base,'/api/diagnostic/attempts')).data;assert.equal(history.length,1);assert.equal(history[0].snapshot.requestAnswers,undefined);
 const backup=(await request(a.base,'/api/backup')).data;assert.deepEqual(JSON.parse(backup.data.diagnostic_attempts[0].snapshot).requestAnswers,body.answers);
 const invalid=structuredClone(backup);const broken=JSON.parse(invalid.data.diagnostic_attempts[0].snapshot);broken.requestAnswers=[-1];invalid.data.diagnostic_attempts[0].snapshot=JSON.stringify(broken);assert.equal((await request(a.base,'/api/backup/import','POST',invalid)).status,400);
 await a.close();a=await setup(file);assert.deepEqual((await request(a.base,'/api/diagnostic','POST',body)).data,first.data);
 assert.equal((await request(a.base,'/api/backup/import','POST',backup)).status,200);assert.deepEqual((await request(a.base,'/api/diagnostic','POST',body)).data,first.data);
 assert.equal((await request(a.base,'/api/diagnostic/attempts/'+body.requestId,'DELETE',{})).status,200);assert.equal((await request(a.base,'/api/diagnostic','POST',body)).status,200);assert.equal((await request(a.base,'/api/diagnostic/attempts')).data.length,1);
}finally{await a.close();await b.close();rmSync(dir,{recursive:true,force:true})}});

test('theory completion and review scheduling roll back together on failure',async()=>{const app=await setup();try{
 app.db.exec("CREATE TRIGGER fail_review BEFORE INSERT ON reviews BEGIN SELECT RAISE(ABORT,'review failure'); END");
 assert.equal((await request(app.base,'/api/lessons/functions/complete','POST',{})).status,500);
 assert.equal(app.db.prepare("SELECT count(*) AS n FROM progress WHERE lesson='functions'").get().n,0);
 assert.equal(app.db.prepare("SELECT count(*) AS n FROM reviews WHERE lesson='functions'").get().n,0);
 app.db.exec('DROP TRIGGER fail_review');const first=await request(app.base,'/api/lessons/functions/complete','POST',{});assert.equal(first.status,200);
 app.db.prepare("UPDATE reviews SET due='2020-01-01T00:00:00.000Z', interval_index=2 WHERE lesson='functions'").run();
 assert.equal((await request(app.base,'/api/lessons/functions/complete','POST',{})).status,200);assert.deepEqual({...app.db.prepare("SELECT due,interval_index FROM reviews WHERE lesson='functions'").get()},{due:'2020-01-01T00:00:00.000Z',interval_index:2});
}finally{await app.close()}});
test('bookmark explicit writes are idempotent, validated and preserved in backup',async()=>{const app=await setup();try{
 const path='/api/bookmarks/functions';assert.equal((await request(app.base,path,'PUT',{bookmarked:'true'})).status,400);assert.equal((await request(app.base,'/api/bookmarks/no-such','PUT',{bookmarked:true})).status,404);
 for(let i=0;i<2;i++)assert.deepEqual((await request(app.base,path,'PUT',{bookmarked:true})).data,{bookmarked:true});
 const backup=(await request(app.base,'/api/backup')).data;assert.equal(backup.data.bookmarks.length,1);
 for(let i=0;i<2;i++)assert.deepEqual((await request(app.base,path,'PUT',{bookmarked:false})).data,{bookmarked:false});
 assert.equal((await request(app.base,'/api/state')).data.bookmarks.length,0);assert.equal((await request(app.base,'/api/backup/import','POST',backup)).status,200);assert.equal((await request(app.base,'/api/state')).data.bookmarks.length,1);
}finally{await app.close()}});
test('bookmark legacy toggles are atomic across connections',async()=>{const dir=mkdtempSync(join(tmpdir(),'academy-bookmark-'));const file=join(dir,'db');const a=await setup(file),b=await setup(file);try{
 const responses=await Promise.all([request(a.base,'/api/bookmarks/functions','POST',{}),request(b.base,'/api/bookmarks/functions','POST',{})]);assert.deepEqual(responses.map(r=>r.status),[200,200]);assert.deepEqual(responses.map(r=>r.data.bookmarked).sort(),[false,true]);assert.equal((await request(a.base,'/api/state')).data.bookmarks.length,0);
}finally{await a.close();await b.close();rmSync(dir,{recursive:true,force:true})}});

test('note list and clearing protect newer edits and preserve versions through backup',async()=>{const dir=mkdtempSync(join(tmpdir(),'academy-notes-list-'));const file=join(dir,'db');const a=await setup(file),b=await setup(file);try{
 assert.deepEqual((await request(a.base,'/api/notes')).data,[]);
 const first=await request(a.base,'/api/notes/functions','PUT',{text:'сохранить 😀',expectedUpdated:null});assert.equal(first.status,200);
 let list=(await request(a.base,'/api/notes')).data;assert.equal(list.length,1);assert.equal(list[0].text,'сохранить 😀');
 const changed=await request(b.base,'/api/notes/functions','PUT',{text:'новая версия',expectedUpdated:first.data.updated});assert.equal(changed.status,200);
 assert.equal((await request(a.base,'/api/notes/functions','PUT',{text:'',expectedUpdated:first.data.updated})).status,409);
 assert.equal((await request(a.base,'/api/notes/functions')).data.text,'новая версия');
 const cleared=await request(a.base,'/api/notes/functions','PUT',{text:'',expectedUpdated:changed.data.updated});assert.equal(cleared.status,200);assert.notEqual(cleared.data.updated,changed.data.updated);assert.deepEqual((await request(a.base,'/api/notes')).data,[]);
 assert.equal((await request(b.base,'/api/notes/functions','PUT',{text:'старый текст',expectedUpdated:changed.data.updated})).status,409);
 assert.equal((await request(b.base,'/api/notes/functions','PUT',{text:'старый текст',expectedUpdated:null})).status,409);
 const backup=(await request(a.base,'/api/backup')).data;assert.equal(backup.data.notes[0].updated,cleared.data.updated);assert.equal((await request(a.base,'/api/backup/import','POST',backup)).status,200);assert.equal((await request(a.base,'/api/notes/functions')).data.updated,cleared.data.updated);
 assert.equal((await request(a.base,'/api/notes/functions','PUT',{text:'новый текст',expectedUpdated:cleared.data.updated})).status,200);assert.equal((await request(a.base,'/api/notes')).data[0].text,'новый текст');
}finally{await a.close();await b.close();rmSync(dir,{recursive:true,force:true})}});

test('exercise history paginates stably and deleting the last success changes solved progress',async()=>{const app=await setup();try{
 const insert=app.db.prepare('INSERT INTO exercise_attempts(exercise,code,mode,status,output,created) VALUES(?,?,?,?,?,?)');
 for(let i=1;i<=105;i++)insert.run('sum-positive','code '+i,i===2?'full':'open',i===2?'Accepted':'Wrong Answer','output '+i,'2026-01-01T00:00:00.000Z');
 insert.run('playground','ignored','open','Wrong Answer','','2026-01-01T00:00:00.000Z');
 const path='/api/exercises/sum-positive/attempts';const first=(await request(app.base,path)).data;assert.equal(first.length,50);assert.equal(first[0].id,105);assert.equal(first.at(-1).id,56);
 insert.run('sum-positive','later','open','Wrong Answer','','2026-01-02T00:00:00.000Z');
 const second=(await request(app.base,path+'?before='+first.at(-1).id)).data,third=(await request(app.base,path+'?before='+second.at(-1).id)).data;
 assert.equal(second.length,50);assert.equal(third.length,5);assert.equal(new Set([...first,...second,...third].map(x=>x.id)).size,105);assert.equal(third.at(-1).id,1);
 for(const q of ['?before=0','?before=-1','?before=1.5','?before=9007199254740992','?before=1&before=2'])assert.equal((await request(app.base,path+q)).status,400);
 assert.equal((await request(app.base,path+'/999999999999999999999')).status,400);assert.equal((await request(app.base,'/api/exercises/unknown/attempts/1')).status,404);
 assert.equal((await request(app.base,'/api/state')).data.solved.length,1);const snapshot=(await request(app.base,'/api/backup')).data;
 assert.equal((await request(app.base,path+'/2','DELETE',{})).status,200);assert.equal((await request(app.base,path+'/2','DELETE',{})).status,404);assert.equal((await request(app.base,'/api/state')).data.solved.length,0);
 assert.equal((await request(app.base,'/api/backup/import','POST',snapshot)).status,200);assert.equal((await request(app.base,'/api/state')).data.solved.length,1);assert.equal((await request(app.base,path+'/2')).data.code,'code 2');
}finally{await app.close()}});

test('history cap never silently claims to save a new accepted result',async()=>{const runner={run:async()=>({status:'Accepted',message:'passed',output:'ok'}),status:async()=>({available:true})};const app=await setup(':memory:',{runner});try{
 app.db.exec("WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<100000) INSERT INTO exercise_attempts(exercise,code,mode,status,output,created) SELECT 'sum-positive','','open','Wrong Answer','','2026-01-01T00:00:00.000Z' FROM n");
 const response=await fetch(app.base+'/api/exercises/sum-positive/run',{method:'POST',headers:{'content-type':'application/json',origin:app.base},body:JSON.stringify({code:'x',mode:'full'})});const result=await response.json();assert.equal(response.status,200);assert.equal(result.status,'Accepted');assert.equal(result.historySaved,false);assert.match(result.historyWarning,/не сохранены/);assert.equal((await request(app.base,'/api/state')).data.solved.length,0);assert.equal(app.db.prepare('SELECT count(*) AS n FROM exercise_attempts').get().n,100000);
}finally{await app.close()}});

test('review actions are atomic, revisioned and recorded with backup compatibility',async()=>{const dir=mkdtempSync(join(tmpdir(),'academy-reviews-v7-'));const file=join(dir,'db');const a=await setup(file),b=await setup(file);try{
 await request(a.base,'/api/lessons/functions/complete','POST',{});let review=(await request(a.base,'/api/state')).data.reviews[0];const payload={action:'postpone1',expectedDue:review.due,expectedInterval:review.interval_index,expectedRevision:review.revision};
 a.db.exec("CREATE TRIGGER review_event_failure BEFORE INSERT ON review_events BEGIN SELECT RAISE(ABORT,'history failure'); END");assert.equal((await request(a.base,'/api/reviews/functions','POST',payload)).status,500);
 assert.deepEqual((await request(a.base,'/api/state')).data.reviews[0],review);assert.equal((await request(a.base,'/api/review-events')).data.length,0);a.db.exec('DROP TRIGGER review_event_failure');
 const results=await Promise.all([request(a.base,'/api/reviews/functions','POST',payload),request(b.base,'/api/reviews/functions','POST',{...payload,action:'reset'})]);assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
 const after=(await request(a.base,'/api/state')).data.reviews[0];assert.equal(after.revision,1);let history=(await request(a.base,'/api/review-events?lesson=functions')).data;assert.equal(history.length,1);assert.equal(history[0].revision,1);assert.equal(history[0].due_before,review.due);assert.equal(history[0].due_after,after.due);
 const stale={action:'postpone7',expectedDue:after.due,expectedInterval:after.interval_index,expectedRevision:0};assert.equal((await request(a.base,'/api/reviews/functions','POST',stale)).status,409);
 const updated=await request(a.base,'/api/reviews/functions','POST',{...stale,expectedRevision:1});assert.equal(updated.status,200);assert.equal(updated.data.revision,2);assert.equal(Date.parse(updated.data.due)-Date.parse(after.due),7*86400000);
 const snapshot=(await request(a.base,'/api/backup')).data;assert.equal(snapshot.version,18);assert.equal(snapshot.data.review_events.length,2);
 const invalid=structuredClone(snapshot);invalid.data.review_events[0].revision=999;assert.equal((await request(a.base,'/api/backup/import','POST',invalid)).status,400);
 const eventId=snapshot.data.review_events[0].id;assert.equal((await request(a.base,'/api/review-events/'+eventId,'DELETE',{})).status,200);assert.equal((await request(a.base,'/api/state')).data.reviews[0].revision,2);
 assert.equal((await request(a.base,'/api/backup/import','POST',snapshot)).status,200);assert.equal((await request(a.base,'/api/review-events')).data.length,2);
 const old=structuredClone(snapshot);old.version=6;delete old.data.review_events;for(const item of old.data.reviews)delete item.revision;assert.equal((await request(a.base,'/api/backup/import','POST',old)).status,200);assert.equal((await request(a.base,'/api/state')).data.reviews[0].revision,0);assert.deepEqual((await request(a.base,'/api/review-events')).data,[]);
}finally{await a.close();await b.close();rmSync(dir,{recursive:true,force:true})}});

test('review history pagination, filtering and deletion do not alter schedules',async()=>{const app=await setup();try{
 await request(app.base,'/api/lessons/functions/complete','POST',{});await request(app.base,'/api/lessons/slices/complete','POST',{});
 const now='2026-01-01T00:00:00.000Z',insert=app.db.prepare('INSERT INTO review_events(lesson,action,due_before,interval_before,due_after,interval_after,revision,created) VALUES(?,?,?,?,?,?,?,?)');
 for(let i=1;i<=55;i++)insert.run('functions','postpone1',now,0,now,0,i,now);insert.run('slices','reset',now,0,now,0,1,now);app.db.prepare('UPDATE reviews SET revision=55 WHERE lesson=?').run('functions');app.db.prepare('UPDATE reviews SET revision=1 WHERE lesson=?').run('slices');
 let page=(await request(app.base,'/api/review-events?lesson=functions')).data;assert.equal(page.length,50);const next=(await request(app.base,'/api/review-events?lesson=functions&before='+page.at(-1).id)).data;assert.equal(next.length,5);assert.equal(new Set([...page,...next].map(x=>x.id)).size,55);
 for(const query of ['?lesson=missing','?before=0','?before=999999999999999999','?before=1&before=2'])assert.equal((await request(app.base,'/api/review-events'+query)).status,400);
 const before=(await request(app.base,'/api/state')).data.reviews;assert.equal((await request(app.base,'/api/review-events/'+page[0].id,'DELETE',{})).status,200);assert.deepEqual((await request(app.base,'/api/state')).data.reviews,before);assert.equal((await request(app.base,'/api/review-events/'+page[0].id,'DELETE',{})).status,404);
 assert.equal((await request(app.base,'/api/backup')).status,200);
}finally{await app.close()}});

test('review postponement, reset and due-only answers follow explicit rules',async()=>{const app=await setup();try{
 await request(app.base,'/api/lessons/functions/complete','POST',{});app.db.prepare("UPDATE reviews SET due='2020-01-01T00:00:00.000Z',interval_index=3 WHERE lesson='functions'").run();
 let review=(await request(app.base,'/api/state')).data.reviews[0];const send=async action=>{const result=await request(app.base,'/api/reviews/functions','POST',{action,expectedDue:review.due,expectedInterval:review.interval_index,expectedRevision:review.revision});if(result.status===200)review={...review,...result.data};return result};
 const postponed=await send('postpone1');assert.equal(postponed.status,200);assert.equal(postponed.data.interval_index,3);assert.ok(Date.parse(postponed.data.due)>=Date.now()+86390000);assert.equal((await send('remembered')).status,409);
 const reset=await send('reset');assert.equal(reset.status,200);assert.equal(reset.data.interval_index,0);assert.equal(reset.data.revision,2);assert.ok(Date.parse(reset.data.due)>=Date.now()+86390000);
 app.db.prepare("UPDATE reviews SET due='2020-01-01T00:00:00.000Z' WHERE lesson='functions'").run();review=(await request(app.base,'/api/state')).data.reviews[0];const remembered=await send('remembered');assert.equal(remembered.data.interval_index,1);assert.equal(remembered.data.revision,3);assert.equal((await request(app.base,'/api/review-events')).data.length,3);
}finally{await app.close()}});

test('review history limit prevents unrecorded schedule changes and deletion frees space',async()=>{const app=await setup();try{
 await request(app.base,'/api/lessons/functions/complete','POST',{});app.db.prepare("UPDATE reviews SET revision=100000 WHERE lesson='functions'").run();
 app.db.exec("WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<100000) INSERT INTO review_events(lesson,action,due_before,interval_before,due_after,interval_after,revision,created) SELECT 'functions','postpone1','2026-01-01T00:00:00.000Z',0,'2026-01-02T00:00:00.000Z',0,x,'2026-01-01T00:00:00.000Z' FROM n");
 const before=(await request(app.base,'/api/state')).data.reviews[0],payload={action:'postpone1',expectedDue:before.due,expectedInterval:before.interval_index,expectedRevision:before.revision};const blocked=await request(app.base,'/api/reviews/functions','POST',payload);assert.equal(blocked.status,409);assert.match(blocked.data.error,/предел истории/);assert.deepEqual((await request(app.base,'/api/state')).data.reviews[0],before);
 assert.equal((await request(app.base,'/api/review-events/1','DELETE',{})).status,200);assert.equal((await request(app.base,'/api/reviews/functions','POST',payload)).status,200);assert.equal((await request(app.base,'/api/state')).data.reviews[0].revision,100001);
}finally{await app.close()}});

test('exhausted review event IDs do not mutate the schedule',async()=>{const app=await setup();try{
 await request(app.base,'/api/lessons/functions/complete','POST',{});const before=(await request(app.base,'/api/state')).data.reviews[0];app.db.prepare("INSERT INTO review_events(id,lesson,action,due_before,interval_before,due_after,interval_after,revision,created) VALUES(?,?,'reset',?,0,?,0,1,?)").run(Number.MAX_SAFE_INTEGER,'functions',before.due,before.due,before.due);app.db.prepare('DELETE FROM review_events').run();
 const result=await request(app.base,'/api/reviews/functions','POST',{action:'reset',expectedDue:before.due,expectedInterval:before.interval_index,expectedRevision:before.revision});assert.equal(result.status,409);assert.match(result.data.error,/идентификаторов/);assert.deepEqual((await request(app.base,'/api/state')).data.reviews[0],before);
}finally{await app.close()}});

test('timed exams finalize once at deadline using only acknowledged answers',async()=>{let time=new Date('2026-01-01T00:00:00.000Z');const clock=()=>new Date(time);const app=await setup(':memory:',{clock});try{
 const exam=(await request(app.base,'/api/exams')).data[0];assert.equal((await request(app.base,'/api/exam-sessions','POST',{examId:exam.id,durationSeconds:1})).status,400);
 let started=(await request(app.base,'/api/exam-sessions','POST',{examId:exam.id,durationSeconds:600})).data;assert.equal(started.deadline,'2026-01-01T00:10:00.000Z');assert.equal(started.finishedReason,null);const partial=started.answers.map((_,i)=>i===0?0:null);
 time=new Date('2026-01-01T00:09:59.999Z');const saved=await request(app.base,'/api/exam-sessions/'+started.id,'PUT',{version:1,answers:partial,finish:false});assert.equal(saved.status,200);assert.equal(saved.data.version,2);
 time=new Date(started.deadline);const late=partial.map(x=>x===null?0:x);assert.equal((await request(app.base,'/api/exam-sessions/'+started.id,'PUT',{version:2,answers:late,finish:true})).status,409);
 const completed=(await request(app.base,'/api/exam-sessions/'+started.id)).data;assert.equal(completed.status,'completed');assert.equal(completed.finishedReason,'timeout');assert.equal(completed.version,3);assert.deepEqual(completed.answers,partial);assert.equal(completed.result.total,partial.length);assert.equal(completed.result.results.filter(r=>!r.answered).length,partial.length-1);assert.ok(completed.result.results.filter(r=>!r.answered).every(r=>!r.correct));
 assert.equal((await request(app.base,'/api/exam-sessions/'+started.id)).data.version,3);const history=(await request(app.base,'/api/exam-sessions')).data;assert.equal(history.find(x=>x.id===started.id).finishedReason,'timeout');
 const backup=(await request(app.base,'/api/backup')).data;assert.equal(backup.version,18);const malformed=structuredClone(backup);malformed.data.exam_sessions[0].deadline='not a date';assert.equal((await request(app.base,'/api/backup/import','POST',malformed)).status,400);assert.equal((await request(app.base,'/api/backup/import','POST',backup)).status,200);assert.equal((await request(app.base,'/api/exam-sessions/'+started.id)).data.finishedReason,'timeout');
 }finally{await app.close()}});

test('timer survives restart and old version 7 backups stay unlimited',async()=>{const dir=mkdtempSync(join(tmpdir(),'academy-exam-timer-'));const file=join(dir,'data.db');let time=new Date('2026-04-02T12:00:00.000Z');const clock=()=>new Date(time);let app=await setup(file,{clock});try{
 const exam=(await request(app.base,'/api/exams')).data[0];const started=(await request(app.base,'/api/exam-sessions','POST',{examId:exam.id,durationSeconds:1200})).data;const initial=(await request(app.base,'/api/backup')).data;const old=structuredClone(initial);old.version=7;for(const row of old.data.exam_sessions){delete row.deadline;delete row.finished_reason}
 await app.close();time=new Date('2026-04-02T12:21:00.000Z');app=await setup(file,{clock});assert.equal((await request(app.base,'/api/exam-sessions/'+started.id)).data.finishedReason,'timeout');
 assert.equal((await request(app.base,'/api/backup/import','POST',initial)).status,200);assert.equal((await request(app.base,'/api/exam-sessions/'+started.id)).data.finishedReason,'timeout');
 assert.equal((await request(app.base,'/api/backup/import','POST',old)).status,200);const legacy=(await request(app.base,'/api/exam-sessions/'+started.id)).data;assert.equal(legacy.status,'active');assert.equal(legacy.deadline,null);assert.deepEqual(legacy.answers,started.answers)
 }finally{await app.close();rmSync(dir,{recursive:true,force:true})}});

test('manual completion remains possible before timed deadline and validates backup fields',async()=>{let t=new Date('2026-02-01T00:00:00.000Z');const app=await setup(':memory:',{clock:()=>new Date(t)});try{const exam=(await request(app.base,'/api/exams')).data[0];const session=(await request(app.base,'/api/exam-sessions','POST',{examId:exam.id,durationSeconds:600})).data;const answers=session.answers.map(()=>0);t=new Date('2026-02-01T00:09:59.999Z');const completed=await request(app.base,'/api/exam-sessions/'+session.id,'PUT',{version:1,answers,finish:true});assert.equal(completed.status,200);assert.equal(completed.data.finishedReason,'submitted');t=new Date('2026-02-01T00:11:00.000Z');assert.equal((await request(app.base,'/api/exam-sessions/'+session.id)).data.finishedReason,'submitted');const backup=(await request(app.base,'/api/backup')).data;for(const modify of [row=>row.deadline='2026-02-01T00:05:00.000Z',row=>row.finished_reason='timeout-invalid',row=>row.finished_reason=null,row=>row.updated=row.deadline]){const invalid=structuredClone(backup);modify(invalid.data.exam_sessions[0]);assert.equal((await request(app.base,'/api/backup/import','POST',invalid)).status,400)}}finally{await app.close()}});

test('deadline reached between validation and SQL update rejects a late save atomically',async()=>{let mode='start',calls=0;const app=await setup(':memory:',{clock:()=>{if(mode==='start')return new Date('2026-03-01T00:00:00.000Z');calls++;return new Date(calls===1?'2026-03-01T00:09:59.999Z':'2026-03-01T00:10:00.000Z')}});try{const exam=(await request(app.base,'/api/exams')).data[0];const session=(await request(app.base,'/api/exam-sessions','POST',{examId:exam.id,durationSeconds:600})).data;mode='boundary';const response=await request(app.base,'/api/exam-sessions/'+session.id,'PUT',{version:1,answers:session.answers.map(()=>0),finish:true});assert.equal(response.status,409);const final=(await request(app.base,'/api/exam-sessions/'+session.id)).data;assert.equal(final.finishedReason,'timeout');assert.ok(final.answers.every(x=>x===null));assert.equal(final.version,2)}finally{await app.close()}});

test('competing connections expire the same attempt only once',async()=>{const dir=mkdtempSync(join(tmpdir(),'academy-exam-race-'));const file=join(dir,'data.db');let t=new Date('2026-05-01T00:00:00.000Z');const clock=()=>new Date(t);const a=await setup(file,{clock}),b=await setup(file,{clock});try{const exam=(await request(a.base,'/api/exams')).data[0];const session=(await request(a.base,'/api/exam-sessions','POST',{examId:exam.id,durationSeconds:600})).data;t=new Date(session.deadline);const results=await Promise.all([request(a.base,'/api/exam-sessions/'+session.id),request(b.base,'/api/exam-sessions/'+session.id)]);assert.deepEqual(results.map(x=>x.data.version),[2,2]);assert.ok(results.every(x=>x.data.finishedReason==='timeout'));assert.equal((await request(a.base,'/api/exam-sessions/'+session.id)).data.version,2)}finally{await b.close();await a.close();rmSync(dir,{recursive:true,force:true})}});
test('Go projects persist, protect concurrent writes and participate in backup',async()=>{const dir=mkdtempSync(join(tmpdir(),'academy-project-')),path=join(dir,'data.db');let a=await setup(path),b=await setup(path);try{
 const files=[{path:'main.go',content:'package main\n'},{path:'internal/task/task_test.go',content:'package task\n'}];let r=await request(a.base,'/api/go-projects','POST',{title:'Проект',files});assert.equal(r.status,201);const id=r.data.id;
 assert.equal((await request(a.base,'/api/go-projects','POST',{title:'bad',files:[{path:'../bad.go',content:'x'}]})).status,400);
 const edits=await Promise.all([request(a.base,`/api/go-projects/${id}`,'PUT',{title:'A',files,version:1}),request(b.base,`/api/go-projects/${id}`,'PUT',{title:'B',files,version:1})]);assert.deepEqual(edits.map(x=>x.status).sort(),[200,409]);
 const snapshot=(await request(a.base,'/api/backup')).data;assert.equal(snapshot.data.go_projects.length,1);const bad=structuredClone(snapshot);bad.data.go_projects[0].files=JSON.stringify([{path:'../x.go',content:''}]);assert.equal((await request(a.base,'/api/backup/import','POST',bad)).status,400);assert.equal((await request(a.base,`/api/go-projects/${id}`)).data.files[1].path,files[1].path);
 assert.equal((await request(a.base,`/api/go-projects/${id}`,'DELETE',{version:1,confirmed:true})).status,409);assert.equal((await request(a.base,`/api/go-projects/${id}`,'DELETE',{version:2,confirmed:true})).status,200);assert.equal((await request(a.base,'/api/backup/import','POST',snapshot)).status,200);
 await b.close();await a.close();a=await setup(path);b=null;assert.equal((await request(a.base,`/api/go-projects/${id}`)).data.files[1].content,files[1].content);
 const old=structuredClone(snapshot);old.version=8;delete old.data.go_projects;assert.equal((await request(a.base,'/api/backup/import','POST',old)).status,200);assert.deepEqual((await request(a.base,'/api/go-projects')).data,[]);
 }finally{if(b)await b.close();await a.close();rmSync(dir,{recursive:true,force:true})}});
test('Go project execution requires local origin and explicit confirmation',async()=>{let seen;const app=await setup(':memory:',{runner:{runProject:async x=>(seen=x,{status:'Completed',output:''})}});try{const files=[{path:'main.go',content:'package main'}],p=(await request(app.base,'/api/go-projects','POST',{title:'P',files})).data;const url=app.base+'/api/go-projects/'+p.id+'/run',payload={files,mode:'test',confirmed:true};assert.equal((await request(app.base,url.slice(app.base.length),'POST',payload)).status,403);const run=async(data,headers={})=>fetch(url,{method:'POST',headers:{'content-type':'application/json',origin:app.base,...headers},body:JSON.stringify(data)});assert.equal((await run({...payload,confirmed:false})).status,400);assert.equal((await run(payload,{'x-academy-development-proxy':'1'})).status,403);assert.equal((await run(payload)).status,200);assert.ok(seen.signal instanceof AbortSignal);assert.equal(seen.signal.aborted,false);assert.deepEqual({files:seen.files,mode:seen.mode},{files,mode:'test'});}finally{await app.close()}});
