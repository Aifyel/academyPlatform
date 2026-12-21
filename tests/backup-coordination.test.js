import test from 'node:test';
import assert from 'node:assert/strict';
import {request} from 'node:http';
import {createApp} from '../server/app.js';
async function listen(app){await new Promise(r=>app.server.listen(0,'127.0.0.1',r));return `http://127.0.0.1:${app.server.address().port}`}
async function close(app){await new Promise(r=>app.server.close(r));await app.closeLabs();app.db.close()}
const headers=base=>({'content-type':'application/json',origin:base});
const post=(base,path,body)=>fetch(base+path,{method:'POST',headers:headers(base),body:JSON.stringify(body)});
test('import is rejected while a runner continues even after its client disconnects',async()=>{
 let enter,release;const entered=new Promise(r=>enter=r),gate=new Promise(r=>release=r);const runner={run:async()=>{enter();await gate;return {status:'Accepted',output:'ok'}},close:async()=>{}};const app=createApp(':memory:',{runner}),base=await listen(app);let running;
 try{const backup=await (await fetch(base+'/api/backup')).json();const controller=new AbortController();running=fetch(base+'/api/exercises/sum-positive/run',{method:'POST',headers:headers(base),body:JSON.stringify({code:'package solution',mode:'full'}),signal:controller.signal}).catch(()=>null);await entered;controller.abort();await running;const r=await post(base,'/api/backup/import',backup);assert.equal(r.status,409);assert.equal((await r.json()).restoreNotStarted,true);assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM exercise_attempts').get().n,0);
 release();await new Promise(r=>setImmediate(r));assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM exercise_attempts').get().n,1);const success=await post(base,'/api/backup/import',backup);assert.equal(success.status,200);assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM exercise_attempts').get().n,0)
 }finally{release();await running;await close(app)}
});
test('partial import blocks API until client disconnects but permits health and shutdown',async()=>{
 let accepted=0;const app=createApp(':memory:',{onShutdown:()=>{accepted++}}),base=await listen(app);let started,aborted;const startedP=new Promise(r=>started=r),abortedP=new Promise(r=>aborted=r);app.server.on('request',req=>{if(req.url==='/api/backup/import'){req.once('aborted',aborted);started()}});const req=request(base+'/api/backup/import',{method:'POST',headers:{...headers(base),'content-length':100}});req.on('error',()=>{});
 try{req.flushHeaders();req.write('{');await startedP;assert.equal((await fetch(base+'/api/health')).status,200);const read=await fetch(base+'/api/state');assert.equal(read.status,409);assert.match((await read.json()).error,/Импорт резервной копии/);const write=await post(base,'/api/bookmarks/slices',{});assert.equal(write.status,409);assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM bookmarks').get().n,0);const another=await post(base,'/api/backup/import',{});assert.equal(another.status,409);assert.equal((await another.json()).restoreNotStarted,true);const shutdown=await post(base,'/api/application/shutdown',{confirmed:true});assert.equal(shutdown.status,202);await new Promise(r=>setImmediate(r));assert.equal(accepted,1);let drained=false;const waiting=app.waitForDrain().then(()=>{drained=true});await new Promise(r=>setImmediate(r));assert.equal(drained,false);
 req.destroy();await abortedP;await waiting;assert.equal(drained,true);assert.equal((await post(base,'/api/bookmarks/slices',{})).status,503)
 }finally{req.destroy();await close(app)}
});
