import test from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../server/app.js';
import {createPostgresLab} from '../server/postgres-lab.js';
async function setup(options={}){const app=createApp(':memory:',options);await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${app.server.address().port}`;return {...app,base,close:async()=>{await new Promise(r=>app.server.close(r));app.db.close()}}}
async function post(base,path,data,headers={}){const response=await fetch(base+'/api/postgres/'+path,{method:'POST',headers:{'Content-Type':'application/json',origin:base,...headers},body:JSON.stringify(data)});return {status:response.status,data:await response.json()}}

test('actual PostgreSQL WASM session supports DDL, writes, transactions and cleanup',async()=>{const app=await setup();try{
 assert.equal((await post(app.base,'start',{confirmed:false})).status,400);
 assert.equal((await post(app.base,'start',{confirmed:true},{origin:'http://evil.test'})).status,403);
 assert.equal((await post(app.base,'start',{confirmed:true},{'x-academy-development-proxy':'1'})).status,403);
 const start=await post(app.base,'start',{confirmed:true});assert.equal(start.status,201);const session=start.data.session;assert.equal((await post(app.base,'start',{confirmed:true})).status,409);
 const run=async query=>post(app.base,'run',{session,query});
 let r=await run('select version() as version');assert.equal(r.status,200);assert.match(r.data.sets[0].rows[0][0],/PostgreSQL.*PGlite/);
 r=await run('create table accounts(id integer primary key, amount integer not null); insert into accounts values (1,10)');assert.equal(r.status,200);assert.equal(r.data.sets.length,2);
 const state=await fetch(app.base+'/api/state');assert.deepEqual((await state.json()).progress,[]);
 assert.equal((await run('begin')).status,200);assert.equal((await run('update accounts set amount=99 where id=1')).status,200);assert.equal((await run('rollback')).status,200);r=await run('select amount from accounts');assert.deepEqual(r.data.sets[0].rows,[[10]]);
 r=await run("select 'a' as duplicate, 'b' as duplicate");assert.deepEqual(r.data.sets[0].columns,['duplicate','duplicate']);assert.deepEqual(r.data.sets[0].rows,[['a','b']]);
 r=await run('select generate_series(1,250)');assert.equal(r.data.sets[0].rows.length,200);assert.equal(r.data.truncated,true);
 r=await run("select repeat('x',5000)");assert.equal(r.data.cellsTruncated,true);assert.equal(r.data.sets[0].rows[0][0].length,4097);
 r=await run("select '{\"name\":\"go\"}'::jsonb ->> 'name' as n");assert.equal(r.data.sets[0].rows[0][0],'go');
 r=await run('select * from missing_table');assert.equal(r.status,400);assert.equal(r.data.sessionEnded,undefined);assert.equal((await run('select count(*) from accounts')).status,200);
 assert.equal((await post(app.base,'run',{session:'pg-11111111-1111-4111-8111-111111111111',query:'select 1'})).status,409);
 assert.equal((await post(app.base,'stop',{session})).status,200);assert.equal((await post(app.base,'status',{session})).status,410);
}finally{await app.close()}});

test('postgres cancellation ends the session and releases the process',async()=>{const lab=createPostgresLab({queryTimeout:15000});try{
 const started=await lab.start(true);assert.equal(started.status,201);const token=started.body.session;const controller=new AbortController();const pending=lab.run(token,'select pg_sleep(30)',{signal:controller.signal});const concurrent=await lab.run(token,'select 1');assert.equal(concurrent.status,409);controller.abort();const result=await pending;assert.equal(result.body.sessionEnded,true);assert.equal(lab.status(token).status,410);
}finally{await lab.close()}});

test('session automatically expires after inactivity',async()=>{const lab=createPostgresLab({idleTimeout:50});try{const started=await lab.start(true);assert.equal(started.status,201);await new Promise(r=>setTimeout(r,250));assert.equal(lab.status(started.body.session).status,410)}finally{await lab.close()}});

test('timed-out command destroys session; a new session starts with an empty database',async()=>{const lab=createPostgresLab({queryTimeout:2000});try{
 const first=await lab.start(true);assert.equal(first.status,201);const token=first.body.session;assert.equal((await lab.run(token,'create table must_disappear(n int)')).status,200);
 const timed=await lab.run(token,'select pg_sleep(30)');assert.equal(timed.status,504);assert.equal(timed.body.sessionEnded,true);assert.equal(lab.status(token).status,410);
 const second=await lab.start(true);assert.equal(second.status,201);const missing=await lab.run(second.body.session,'select * from must_disappear');assert.equal(missing.status,400);assert.equal((await lab.stop(second.body.session)).status,200);
}finally{await lab.close()}});
