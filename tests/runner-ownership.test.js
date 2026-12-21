import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDockerRunner} from '../server/runner.js';
import {createRunnerJournal} from '../server/runner-journal.js';
const id='a'.repeat(64),endpoint='unix:///var/run/docker.sock';

function fake({inspect,remove,list}={}){
 let name,calls=[];
 const run=async(_cmd,args)=>{
  calls.push(args);if(args[0]==='context')return {code:0,output:endpoint};
  switch(args[2]){
   case 'run': name=args[args.indexOf('--name')+1];assert.ok(args.includes('academy.component=go-runner'));assert.ok(args.includes(`academy.session=${name}`));return {code:0,output:'ok'};
   case 'inspect':return inspect?inspect(args,name):{code:0,output:`${id} go-runner ${name}`};
   case 'rm':return remove?remove(args,name):{code:0,output:''};
   case 'ps':return list?list(args,name):{code:0,output:''};
   default:return {code:0,output:''};
  }
 };return {run,calls,get name(){return name}};
}
const request={exercise:'playground',mode:'program',code:'package main'};
test('runner verifies labels and removes immutable ID even if name is reused',async()=>{
 const docker=fake({remove:args=>{assert.equal(args[4],id);return {code:0,output:''}}});
 const runner=createDockerRunner({runCommand:docker.run});try{assert.equal((await runner.run(request)).status,'Completed');assert.ok(docker.calls.some(a=>a[2]==='inspect'&&a.at(-1)===docker.name));assert.ok(docker.calls.some(a=>a[2]==='rm'&&a[4]===id))}finally{await runner.close()}
});
test('foreign, legacy unlabelled, malformed and truncated inspection never deletes by name',async()=>{
 for(const inspect of [(_a,n)=>({code:0,output:`${id} go-runner another-${n}`}),()=>({code:0,output:`${id} <no value> <no value>`}),()=>({code:0,output:'bad'}),(_a,n)=>({code:0,output:`${id} go-runner ${n}`,truncated:true})]){
  const dir=mkdtempSync(join(tmpdir(),'academy-runner-owner-')),journal=createRunnerJournal(dir),docker=fake({inspect});
  const runner=createDockerRunner({runCommand:docker.run,journal});
  try{const result=await runner.run(request);assert.equal(result.cleanupPending,true);assert.equal(docker.calls.some(a=>a[2]==='rm'),false);assert.ok(existsSync(join(dir,'pending.json')))}finally{await runner.close();rmSync(dir,{recursive:true,force:true})}
 }
});
test('failed remove checks original ID, retains journal until original is absent',async()=>{
 let present=true;const dir=mkdtempSync(join(tmpdir(),'academy-runner-owner-')),journal=createRunnerJournal(dir);
 const docker=fake({remove:()=>({code:1,output:'failed'}),list:args=>{assert.ok(args.includes(`id=${id}`));return {code:0,output:present?id:''}}});
 const runner=createDockerRunner({runCommand:docker.run,journal});
 try{assert.equal((await runner.run(request)).cleanupPending,true);assert.ok(existsSync(join(dir,'pending.json')));present=false;assert.equal((await runner.retryCleanup()).available,true);assert.equal(existsSync(join(dir,'pending.json')),false)}finally{await runner.close();rmSync(dir,{recursive:true,force:true})}
});
test('failed inspect can clear only after a successful exact-name empty list',async()=>{
 let output='occupied';const docker=fake({inspect:()=>({code:1,output:'not found'}),list:args=>{assert.ok(args.includes(`name=^/${docker.name}$`));return {code:0,output}}});const runner=createDockerRunner({runCommand:docker.run});
 try{assert.equal((await runner.run(request)).cleanupPending,true);assert.equal(docker.calls.some(a=>a[2]==='rm'),false);output='';assert.equal((await runner.retryCleanup()).available,true)}finally{await runner.close()}
});

test('failed removal saves ID and restart recovers by ID after rename and name reuse',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'academy-runner-restart-'));let originalName;
 try{
  const journal=createRunnerJournal(dir),first=fake({inspect:(args,name)=>{originalName=name;return {code:0,output:`${id} go-runner ${name}`}},remove:()=>({code:1,output:'failed'}),list:()=>({code:0,output:id})});
  const lab=createDockerRunner({journal,runCommand:first.run});
  assert.equal((await lab.run(request)).cleanupPending,true);assert.equal(journal.read().containerId,id);await lab.close();
  const calls=[],j2=createRunnerJournal(dir),recovered=createDockerRunner({journal:j2,runCommand:async(_cmd,args)=>{
   calls.push(args);if(args[0]==='context')return {code:0,output:endpoint};
   if(args[2]==='inspect'){assert.equal(args.at(-1),id);return {code:0,output:`${id} go-runner ${originalName}`}}
   if(args[2]==='rm'){assert.equal(args[4],id);return {code:0,output:''}}
   return {code:0,output:''};
  }});
  try{assert.equal((await recovered.retryCleanup()).available,true);assert.equal(j2.read(),null);assert.ok(calls.some(a=>a[2]==='rm'))}finally{await recovered.close()}
 }finally{rmSync(dir,{recursive:true,force:true})}
});

test('journal binding failure blocks removal and retains the recovery record',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'academy-runner-bind-')),inner=createRunnerJournal(dir),journal={...inner,bindContainer(){throw Error('disk failure')}},docker=fake();
 const runner=createDockerRunner({runCommand:docker.run,journal});
 try{assert.equal((await runner.run(request)).cleanupPending,true);assert.equal(docker.calls.some(a=>a[2]==='rm'),false);assert.ok(inner.read());assert.equal(inner.read().containerId,undefined)}finally{await runner.close();rmSync(dir,{recursive:true,force:true})}
});

test('journal change during inspection prevents the removal command',async()=>{
 const {writeFileSync,readFileSync}=await import('node:fs');const dir=mkdtempSync(join(tmpdir(),'academy-runner-change-')),journal=createRunnerJournal(dir);let changed;
 const docker=fake({inspect:(_args,name)=>{changed=JSON.stringify({version:1,endpoint,name:'academy-bbbbbbbbbbbbbbbbbbbbbbbb'});writeFileSync(join(dir,'pending.json'),changed);return {code:0,output:`${id} go-runner ${name}`}}});
 const runner=createDockerRunner({runCommand:docker.run,journal});
 try{assert.equal((await runner.run(request)).cleanupPending,true);assert.equal(docker.calls.some(a=>a[2]==='rm'),false);assert.equal(readFileSync(join(dir,'pending.json'),'utf8'),changed)}finally{await runner.close();rmSync(dir,{recursive:true,force:true})}
});
