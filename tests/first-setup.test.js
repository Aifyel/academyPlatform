import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server/app.js';
import {readFirstSetup,writeFirstSetup,validFirstSetup} from '../server/first-setup.js';

async function serve(app){
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 const base=`http://127.0.0.1:${app.server.address().port}`;
 const request=async(path,method='GET',body)=>{
  const response=await fetch(base+path,{method,headers:body?{'content-type':'application/json',origin:base}:undefined,body:body?JSON.stringify(body):undefined});
  return {status:response.status,data:await response.json()};
 };
 return {base,request};
}

test('first-setup file persists completion across app restarts and resets',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'academy-first-setup-'));
 const setupPath=join(dir,'academy-setup.json'),dbPath=join(dir,'academy.db');
 try{
  const app=createApp(dbPath,{firstSetupPath:setupPath});const {request}=await serve(app);
  let result=await request('/api/first-setup');assert.deepEqual(result.data,{completed:false,setup:null});
  result=await request('/api/first-setup/complete','POST',{dockerAvailable:true,goReady:'yes',postgresReady:true,skipped:[]});
  assert.equal(result.status,400);
  result=await request('/api/first-setup/complete','POST',{dockerAvailable:true,goReady:true,postgresReady:false,skipped:['postgres']});
  assert.equal(result.status,200);assert.equal(result.data.completed,true);assert.equal(result.data.setup.dockerAvailable,true);assert.deepEqual(result.data.setup.skipped,['postgres']);
  assert.ok(existsSync(setupPath));
  const saved=JSON.parse(readFileSync(setupPath,'utf8'));assert.ok(validFirstSetup(saved));assert.ok(!Number.isNaN(Date.parse(saved.completedAt)));
  await new Promise(resolve=>app.server.close(resolve));await app.closeLabs();app.db.close();
  const app2=createApp(dbPath,{firstSetupPath:setupPath});const second=await serve(app2);
  result=await second.request('/api/first-setup');assert.equal(result.data.completed,true);assert.equal(result.data.setup.goReady,true);
  result=await second.request('/api/first-setup/reset','POST',{});
  assert.equal(result.status,400);assert.ok(existsSync(setupPath));
  result=await second.request('/api/first-setup/reset','POST',{confirmed:true});
  assert.equal(result.status,200);assert.deepEqual(result.data,{completed:false,setup:null});assert.equal(JSON.parse(readFileSync(setupPath,'utf8')).completed,false);
  result=await second.request('/api/first-setup');assert.equal(result.data.completed,false);
  await new Promise(resolve=>app2.server.close(resolve));await app2.closeLabs();app2.db.close();
 }finally{rmSync(dir,{recursive:true,force:true})}
});

test('existing database without a setup file is treated as legacy completed, corrupt file reopens the wizard',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'academy-first-setup-legacy-'));
 const setupPath=join(dir,'academy-setup.json'),dbPath=join(dir,'academy.db');
 try{
  let app=createApp(dbPath,{firstSetupPath:setupPath});await new Promise(resolve=>app.server.close(resolve));await app.closeLabs();app.db.close();
  app=createApp(dbPath,{firstSetupPath:setupPath});const {request}=await serve(app);
  let result=await request('/api/first-setup');assert.deepEqual(result.data,{completed:true,setup:null,legacy:true});
  await new Promise(resolve=>app.server.close(resolve));await app.closeLabs();app.db.close();
  writeFileSync(setupPath,'не json');
  assert.deepEqual(readFirstSetup(setupPath),{completed:false,setup:null,invalid:true});
  app=createApp(dbPath,{firstSetupPath:setupPath});const third=await serve(app);
  result=await third.request('/api/first-setup');assert.equal(result.data.completed,false);assert.equal(result.data.invalid,true);
  result=await third.request('/api/first-setup/complete','POST',{dockerAvailable:null,goReady:null,postgresReady:null,skipped:['docker','go','postgres']});
  assert.equal(result.status,200);
  await new Promise(resolve=>app.server.close(resolve));await app.closeLabs();app.db.close();
  assert.equal(writeFirstSetup(setupPath,{dockerAvailable:true,goReady:true,postgresReady:true,skipped:['docker','docker']},new Date().toISOString()),null);
 }finally{rmSync(dir,{recursive:true,force:true})}
});

test('completing first setup with postgres ready auto-creates the persistent database',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'academy-first-setup-auto-'));
 const setupPath=join(dir,'academy-setup.json'),dbPath=join(dir,'academy.db');
 let started=false,resumed=false;
 const fakePersistent={
  status:async()=>({status:200,body:{ok:true,exists:false,connected:false}}),
  start:async()=>{started=true;return {status:200,body:{ok:true,session:'token'}}},
  resume:async()=>{resumed=true;return {status:200,body:{ok:true,session:'token'}}},
  close:async()=>{}
 };
 try{
  const app=createApp(dbPath,{firstSetupPath:setupPath,persistentPostgres:fakePersistent});
  const {request}=await serve(app);
  const result=await request('/api/first-setup/complete','POST',{dockerAvailable:true,goReady:true,postgresReady:true,skipped:[]});
  assert.equal(result.status,200);
  await new Promise(resolve=>setTimeout(resolve,80));
  assert.equal(started,true);assert.equal(resumed,false);
  await new Promise(resolve=>app.server.close(resolve));await app.closeLabs();app.db.close();
 }finally{rmSync(dir,{recursive:true,force:true})}
});

test('app startup auto-resumes the persistent database when the setup file says postgres is ready',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'academy-first-setup-boot-'));
 const setupPath=join(dir,'academy-setup.json'),dbPath=join(dir,'academy.db');
 let started=false,resumed=false;
 const fakePersistent={
  status:async()=>({status:200,body:{ok:true,exists:true,connected:false}}),
  start:async()=>{started=true;return {status:200,body:{ok:true}}},
  resume:async()=>{resumed=true;return {status:200,body:{ok:true,session:'token'}}},
  close:async()=>{}
 };
 try{
  assert.ok(writeFirstSetup(setupPath,{dockerAvailable:true,goReady:true,postgresReady:true,skipped:[]},new Date().toISOString()));
  const app=createApp(dbPath,{firstSetupPath:setupPath,persistentPostgres:fakePersistent});
  await new Promise(resolve=>setTimeout(resolve,80));
  assert.equal(resumed,true);assert.equal(started,false);
  await app.closeLabs();app.db.close();
 }finally{rmSync(dir,{recursive:true,force:true})}
});
