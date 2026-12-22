import {mockRunner} from './fixtures/mock-runner-local.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {command} from '../server/runner.js';

const deadline=(ms)=>new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('command did not finish')),ms);timer.unref()});
async function waitForFile(path){
 const until=Date.now()+7000;
 while(!existsSync(path)&&Date.now()<until)await new Promise(resolve=>setTimeout(resolve,25));
 assert.ok(existsSync(path),'trusted child did not become ready');
}
function killMarker(path){
 if(existsSync(path))try{process.kill(Number(readFileSync(path,'utf8')),'SIGKILL')}catch{}
}
const stubborn="process.on('SIGTERM',()=>{});require('node:fs').writeFileSync(process.argv[1],String(process.pid));process.stdout.write('ready\\n');setInterval(()=>{},1000)";

test('cancellation escalates if the direct child ignores SIGTERM',{skip:process.platform==='win32',timeout:15000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),'academy-cli-abort-')),marker=join(dir,'pid'),controller=new AbortController();
 let running;try{
  running=command(process.execPath,['-e',stubborn,marker],{timeout:10000,signal:controller.signal});
  await waitForFile(marker);const pid=Number(readFileSync(marker,'utf8'));controller.abort();
  const result=await Promise.race([running,deadline(5000)]);
  assert.equal(result.cancelled,true);assert.equal(result.code,null);assert.match(result.output,/ready/);
  assert.throws(()=>process.kill(pid,0),e=>e.code==='ESRCH');
 }finally{controller.abort();killMarker(marker);if(running)await Promise.race([running,deadline(5000)]);rmSync(dir,{recursive:true,force:true})}
});

test('timeout escalates if the direct child ignores SIGTERM',{skip:process.platform==='win32',timeout:15000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),'academy-cli-timeout-')),marker=join(dir,'pid');let running;
 try{
  running=command(process.execPath,['-e',stubborn,marker],{timeout:3000});await waitForFile(marker);const pid=Number(readFileSync(marker,'utf8'));
  const result=await Promise.race([running,deadline(7000)]);
  assert.equal(result.timedOut,true);assert.equal(result.code,null);assert.match(result.output,/ready/);
  assert.throws(()=>process.kill(pid,0),e=>e.code==='ESRCH');
 }finally{killMarker(marker);if(running)await Promise.race([running,deadline(5000)]);rmSync(dir,{recursive:true,force:true})}
});

test('timeout releases inherited pipes after the direct child has exited',{skip:process.platform==='win32',timeout:15000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),'academy-cli-pipes-')),marker=join(dir,'pid');let running;
 try{
  const script="const c=require('node:child_process').spawn(process.execPath,['-e','setTimeout(()=>{},15000)'],{stdio:'inherit'});require('node:fs').writeFileSync(process.argv[1],String(c.pid));c.unref()";
  running=command(process.execPath,['-e',script,marker],{timeout:1500});await waitForFile(marker);
  const result=await Promise.race([running,deadline(6000)]);
  assert.equal(result.timedOut,true);assert.equal(result.code,0);
 }finally{killMarker(marker);if(running)await Promise.race([running,deadline(5000)]);rmSync(dir,{recursive:true,force:true})}
});

test('runner remains blocked until the local child exits after abort, then cleans up',{skip:process.platform==='win32',timeout:20000},async()=>{
 const {access}=await import('node:fs/promises');
 const {createLocalGoRunner:realCreateLocalGoRunner}=await import('../server/runner.js');const createLocalGoRunner=mockRunner(realCreateLocalGoRunner);
 const dir=mkdtempSync(join(tmpdir(),'academy-cli-runner-')),marker=join(dir,'pid'),controller=new AbortController();
 let childFinished=false,workdir,operation;
 const runner=createLocalGoRunner({runCommand:async(program,args,options)=>{
  if(program==='go'&&args[0]==='build'){
   workdir=options.cwd;
   const result=await command(process.execPath,['-e',stubborn,marker],{...options,timeout:10000});childFinished=true;return result;
  }
  return {code:0,output:''};
 }});
 try{
  operation=runner.run({exercise:'playground',mode:'program',code:'package main',signal:controller.signal});
  await waitForFile(marker);controller.abort();
  const busy=await runner.run({exercise:'playground',mode:'program',code:'package main'});
  assert.equal(busy.status,'Runner Unavailable');assert.equal(childFinished,false);
  const result=await Promise.race([operation,deadline(6000)]);
  assert.equal(result.status,'Cancelled');assert.equal(childFinished,true);
  await assert.rejects(access(workdir));
  assert.equal((await runner.status()).available,true);
 }finally{
  controller.abort();killMarker(marker);if(operation)await Promise.race([operation,deadline(5000)]);
  await runner.close();rmSync(dir,{recursive:true,force:true});
 }
});

test('failed or timed-out Go version probe is reported as unavailable, never as ready',async()=>{
 const {createLocalGoRunner:realCreateLocalGoRunner}=await import('../server/runner.js');
 for(const probe of [{code:null,timedOut:true,output:''},{code:null,failed:true,output:''},{code:1,output:'command not found'}]){
  const runner=realCreateLocalGoRunner({runCommand:async()=>probe});
  try{
   const status=await runner.status();assert.equal(status.available,false);assert.equal(status.reason,'go_missing');assert.match(status.message,/Локальный Go не найден/);
   assert.equal((await runner.prepareImage()).available,false);
   assert.equal((await runner.run({exercise:'playground',code:'package main',mode:'program'})).status,'Runner Unavailable');
  }finally{await runner.close()}
 }
});
