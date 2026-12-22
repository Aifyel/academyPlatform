import {mockRunner} from './fixtures/mock-runner-local.js';
import {createLocalGoRunner as realCreateLocalGoRunner} from '../server/runner.js';
const createLocalGoRunner=mockRunner(realCreateLocalGoRunner);
import test from 'node:test';import assert from 'node:assert/strict';import {access} from 'node:fs/promises';import {createApp} from '../server/app.js';

test('temporary workdir is removed after a successful run and status passthroughs stay available',async()=>{
 let dir;
 const r=createLocalGoRunner({runCommand:async(cmd,args,opts)=>{if(cmd==='go'&&args[0]==='build')dir=opts.cwd;return {code:0,output:'hello'}}});
 const result=await r.run({exercise:'playground',mode:'program',code:'package main'});
 assert.equal(result.status,'Completed');
 await assert.rejects(access(dir));
 assert.equal((await r.prepareImage()).available,true);
 assert.equal((await r.retryCleanup()).available,true);
 assert.equal((await r.status()).cleanupPending,undefined);
});

test('workdir is removed even when the program fails',async()=>{
 let dir;
 const r=createLocalGoRunner({runCommand:async(cmd,args,opts)=>{if(cmd==='go'&&args[0]==='build'){dir=opts.cwd;return {code:0,output:''}}if(cmd.endsWith('.academy-run-bin'))return {code:1,output:'boom'};return {code:0,output:''}}});
 assert.equal((await r.run({exercise:'playground',mode:'program',code:'package main'})).status,'Runtime Error');
 await assert.rejects(access(dir));
});

test('successful graded output produces Accepted and cleans up the workdir',async()=>{
 const output=[{Action:'pass',Test:'TestSumPositiveExample'},{Action:'pass',Test:'TestSumPositiveEdges'},{Action:'pass',Test:'TestSumPositiveDoesNotModifyInput'},{Action:'pass',Package:'academy.local/solution'}].map(JSON.stringify).join('\n');
 let dir;
 const r=createLocalGoRunner({runCommand:async(cmd,args,opts)=>{if(cmd==='go'&&args[0]==='test'){dir=opts.cwd;return {code:0,output}}return {code:0,output:''}}});
 const result=await r.run({exercise:'sum-positive',mode:'full',code:'package solution'});
 assert.equal(result.status,'Accepted');
 await assert.rejects(access(dir));
});

test('cleanup API requires loopback origin, confirmation and refuses development proxy',async()=>{
 let retries=0;
 const app=createApp(':memory:',{runner:{retryCleanup:async()=>{retries++;return {available:true}},status:async()=>({available:false}),close:async()=>{}}});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
 const base=`http://127.0.0.1:${app.server.address().port}`;
 const req=(body,origin=base,extra={})=>fetch(base+'/api/runner/cleanup',{method:'POST',headers:{'content-type':'application/json',...(origin?{origin}:{}),...extra},body:JSON.stringify(body)});
 try{
  assert.equal((await req({confirmed:true},null)).status,403);
  assert.equal((await req({confirmed:false})).status,400);
  assert.equal((await req({confirmed:true},base,{'x-academy-development-proxy':'1'})).status,403);
  assert.equal(retries,0);
  assert.equal((await req({confirmed:true})).status,200);
  assert.equal(retries,1);
 }finally{await new Promise(r=>app.server.close(r));await app.closeLabs();app.db.close()}
});
