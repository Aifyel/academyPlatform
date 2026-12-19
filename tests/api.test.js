import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server/app.js';
import {request as httpRequest} from 'node:http';

async function setup(path=':memory:',options={}) { const app=createApp(path,options); await new Promise(r=>app.server.listen(0,'127.0.0.1',r)); const base=`http://127.0.0.1:${app.server.address().port}`;return {...app,base,close:async()=>{await new Promise(r=>app.server.close(r));app.db.close()}}; }
async function request(base,path,method='GET',body) {const r=await fetch(base+path,{method,headers:body?{'content-type':'application/json'}:{},body:body?JSON.stringify(body):undefined});return {status:r.status,data:await r.json()};}
test('catalogue has unique references and valid questions, without exposed answers',async()=>{const app=await setup();try{const {data}=await request(app.base,'/api/catalog');const ids=data.lessons.map(x=>x.id);assert.equal(new Set(ids).size,ids.length);for(const m of data.modules){for(const id of m.lessons)assert.ok(ids.includes(id))}for(const l of data.lessons){assert.ok(l.theory&&l.example&&l.backend&&l.mistake);assert.ok(l.question.options.length>1);assert.equal(l.question.answer,undefined)}}finally{await app.close()}});
test('quiz validation, progress and review schedule are idempotent',async()=>{const app=await setup();try{assert.equal((await request(app.base,'/api/lessons/functions/quiz','POST',{answer:10})).status,400);let q=await request(app.base,'/api/lessons/functions/quiz','POST',{answer:1});assert.equal(q.data.correct,false);q=await request(app.base,'/api/lessons/functions/quiz','POST',{answer:0});assert.equal(q.data.correct,true);await request(app.base,'/api/lessons/functions/complete','POST',{});await request(app.base,'/api/lessons/functions/complete','POST',{});let state=(await request(app.base,'/api/state')).data;assert.equal(state.progress.length,1);assert.equal(state.progress[0].quiz_passed,1);assert.equal(state.reviews.length,1);app.db.prepare("UPDATE reviews SET due='2020-01-01T00:00:00.000Z' WHERE lesson='functions'").run();await request(app.base,'/api/reviews/functions','POST',{remembered:true,expectedDue:'2020-01-01T00:00:00.000Z',expectedInterval:0});state=(await request(app.base,'/api/state')).data;assert.equal(state.reviews[0].interval_index,1);app.db.prepare("UPDATE reviews SET due='2020-01-01T00:00:00.000Z' WHERE lesson='functions'").run();await request(app.base,'/api/reviews/functions','POST',{remembered:false,expectedDue:'2020-01-01T00:00:00.000Z',expectedInterval:1});state=(await request(app.base,'/api/state')).data;assert.equal(state.reviews[0].interval_index,0)}finally{await app.close()}});
test('draft survives restart and detects stale versions',async()=>{const dir=mkdtempSync(join(tmpdir(),'academy-test-'));const path=join(dir,'data.db');let app=await setup(path);try{let result=await request(app.base,'/api/drafts/sum-positive','PUT',{code:'package solution',version:0});assert.equal(result.data.version,1);result=await request(app.base,'/api/drafts/sum-positive','PUT',{code:'stale',version:0});assert.equal(result.status,409);await app.close();app=await setup(path);let state=(await request(app.base,'/api/state')).data;assert.equal(state.drafts[0].code,'package solution');assert.equal(state.drafts[0].version,1);result=await request(app.base,'/api/drafts/sum-positive','PUT',{code:'new',version:1});assert.equal(result.data.version,2)}finally{await app.close();rmSync(dir,{recursive:true,force:true})}});
test('notes, bookmarks and settings persist',async()=>{const app=await setup();try{await request(app.base,'/api/notes/slices','PUT',{text:'Общая память'});await request(app.base,'/api/bookmarks/slices','POST',{});await request(app.base,'/api/settings/theme','PUT',{value:'light'});const s=(await request(app.base,'/api/state')).data;assert.equal(s.notes[0].text,'Общая память');assert.equal(s.bookmarks[0].lesson,'slices');assert.equal(s.settings[0].value,'light');await request(app.base,'/api/bookmarks/slices','POST',{});assert.equal((await request(app.base,'/api/state')).data.bookmarks.length,0)}finally{await app.close()}});
test('runner unavailable and cross-origin write rejected',async()=>{const app=await setup();try{assert.equal((await request(app.base,'/api/runner')).data.available,false);const r=await fetch(app.base+'/api/lessons/functions/complete',{method:'POST',headers:{origin:'https://evil.example','content-type':'application/json'},body:'{}'});assert.equal(r.status,403);assert.equal((await request(app.base,'/api/unknown')).status,404)}finally{await app.close()}});
test('backup round-trip restores persisted data and malformed import leaves data intact',async()=>{const app=await setup();try{
 await request(app.base,'/api/notes/slices','PUT',{text:'Сохранить'});await request(app.base,'/api/lessons/slices/complete','POST',{});
 const snapshot=(await request(app.base,'/api/backup')).data;assert.equal(snapshot.format,'go-backend-academy');assert.equal(snapshot.data.notes[0].text,'Сохранить');
 await request(app.base,'/api/notes/slices','PUT',{text:'Изменено'});
 const invalid=structuredClone(snapshot);invalid.data.reviews[0].interval_index=99;
 assert.equal((await request(app.base,'/api/backup/import','POST',invalid)).status,400);
 assert.equal((await request(app.base,'/api/state')).data.notes[0].text,'Изменено');
 assert.equal((await request(app.base,'/api/backup/import','POST',snapshot)).status,200);
 const restored=(await request(app.base,'/api/state')).data;assert.equal(restored.notes[0].text,'Сохранить');assert.equal(restored.progress[0].lesson,'slices');assert.equal(restored.reviews.length,1);
}finally{await app.close()}});
test('backup rejects duplicate IDs, unknown lessons and future formats',async()=>{const app=await setup();try{
 const snapshot=(await request(app.base,'/api/backup')).data;
 for(const mutate of [s=>s.version=7,s=>s.data.bookmarks=[{lesson:'missing'}],s=>s.data.bookmarks=[{lesson:'slices'},{lesson:'slices'}]]){const invalid=structuredClone(snapshot);mutate(invalid);assert.equal((await request(app.base,'/api/backup/import','POST',invalid)).status,400)}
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
 await request(app.base,'/api/notes/slices','PUT',{text:'legacy'});const backup=(await request(app.base,'/api/backup')).data;backup.version=1;delete backup.data.exercise_attempts;
 await request(app.base,'/api/notes/slices','PUT',{text:'changed'});
 assert.equal((await request(app.base,'/api/backup/import','POST',backup)).status,200);
 assert.equal((await request(app.base,'/api/state')).data.notes[0].text,'legacy');
}finally{await app.close()}});
test('design diagrams use versioned updates and are included in backups',async()=>{const app=await setup();try{
 const diagram={nodes:[{id:'a',type:'Client',label:'Client',description:'',x:20,y:30},{id:'b',type:'Go Service',label:'API',description:'',x:200,y:30}],edges:[{from:'a',to:'b'}]};
 const created=await request(app.base,'/api/designs','POST',{title:'Test',diagram});assert.equal(created.status,201);const id=created.data.id;
 const loaded=(await request(app.base,'/api/designs/'+id)).data;assert.deepEqual(loaded.diagram,diagram);
 assert.equal((await request(app.base,'/api/designs/'+id,'PUT',{title:'Changed',diagram,version:1})).status,200);
 assert.equal((await request(app.base,'/api/designs/'+id,'PUT',{title:'Stale',diagram,version:1})).status,409);
 const backup=(await request(app.base,'/api/backup')).data;assert.equal(backup.version,6);assert.equal(backup.data.design_solutions.length,1);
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
 const snapshot=(await request(app.base,'/api/backup')).data;assert.equal(snapshot.version,6);assert.equal(snapshot.data.diagnostic_attempts.length,1);
 const invalid=structuredClone(snapshot);invalid.data.diagnostic_attempts[0].snapshot=JSON.stringify({moduleTitle:'x',results:[{lesson:'functions',title:'x',correct:'yes',explanation:'x'}]});
 assert.equal((await request(app.base,'/api/backup/import','POST',invalid)).status,400);
 await app.close();app=await setup(file);let rows=(await request(app.base,'/api/diagnostic/attempts')).data;assert.equal(rows.length,1);assert.equal(rows[0].id,submitted.data.id);assert.equal(rows[0].snapshot.results[0].correct,true);
 assert.equal((await request(app.base,'/api/diagnostic/attempts/'+rows[0].id,'DELETE',{})).status,200);assert.equal((await request(app.base,'/api/diagnostic/attempts/'+rows[0].id,'DELETE',{})).status,404);
 assert.equal((await request(app.base,'/api/backup/import','POST',snapshot)).status,200);assert.equal((await request(app.base,'/api/diagnostic/attempts')).data.length,1);
 const old=structuredClone(snapshot);old.version=4;delete old.data.diagnostic_attempts;assert.equal((await request(app.base,'/api/backup/import','POST',old)).status,200);assert.equal((await request(app.base,'/api/diagnostic/attempts')).data.length,0);
}finally{await app.close();rmSync(dir,{recursive:true,force:true})}});
test('review rejects premature and stale responses, concurrent submissions advance only once',async()=>{const dir=mkdtempSync(join(tmpdir(),'academy-review-'));const file=join(dir,'data.db');const a=await setup(file),b=await setup(file);try{
 await request(a.base,'/api/lessons/functions/complete','POST',{});let review=(await request(a.base,'/api/state')).data.reviews[0];
 const current={remembered:true,expectedDue:review.due,expectedInterval:review.interval_index};
 assert.equal((await request(a.base,'/api/reviews/functions','POST',current)).status,409);
 assert.equal((await request(a.base,'/api/reviews/functions','POST',{remembered:true})).status,400);
 assert.equal((await request(a.base,'/api/reviews/functions','POST',{...current,expectedInterval:7})).status,400);
 const old='2020-01-01T00:00:00.000Z';a.db.prepare('UPDATE reviews SET due=? WHERE lesson=?').run(old,'functions');
 const payload={remembered:true,expectedDue:old,expectedInterval:0};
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
 const backup=(await request(a.base,'/api/backup')).data;assert.equal(backup.version,6);assert.equal(backup.data.exam_sessions.length,1);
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
