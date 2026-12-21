import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {createRunnerJournal} from '../server/runner-journal.js';
import {createDockerPostgres} from '../server/docker-postgres.js';

const endpoint='unix:///var/run/docker.sock';
const name='academy-pg-123456789012345678901234';
const containerId='a'.repeat(64),otherId='b'.repeat(64);
const temp=()=>mkdtempSync(join(tmpdir(),'academy-pg-journal-id-'));

test('journal atomically binds a PostgreSQL ID and rejects mismatches and invalid versions',()=>{
 const dir=temp(),j=createRunnerJournal(dir,{kind:'postgres'});
 try{
  assert.throws(()=>j.bindContainer(endpoint,name,containerId));assert.equal(j.acquire(),true);
  j.start(endpoint,name);assert.equal(j.read().containerId,undefined);
  assert.throws(()=>j.bindContainer(endpoint,name,'bad-id'));
  assert.throws(()=>j.bindContainer(endpoint,'academy-pg-000000000000000000000000',containerId));
  j.bindContainer(endpoint,name,containerId);const raw=readFileSync(join(dir,'pending.json'),'utf8');
  assert.deepEqual(JSON.parse(raw),{version:2,endpoint,name,containerId});assert.equal(j.read().containerId,containerId);
  j.bindContainer(endpoint,name,containerId);assert.throws(()=>j.bindContainer(endpoint,name,otherId));
  assert.equal(readFileSync(join(dir,'pending.json'),'utf8'),raw);
  writeFileSync(join(dir,'pending.json'),JSON.stringify({version:2,endpoint,name,containerId:'../invalid'}));
  assert.throws(()=>j.read());assert.throws(()=>j.bindContainer(endpoint,name,containerId));
 }finally{j.release();j.close();rmSync(dir,{recursive:true,force:true})}
});

test('Go runner rejects PostgreSQL names even in v2 journal records',()=>{
 const dir=temp(),j=createRunnerJournal(dir);
 try{writeFileSync(join(dir,'pending.json'),JSON.stringify({version:2,endpoint,name,containerId}));assert.throws(()=>j.read())}
 finally{j.close();rmSync(dir,{recursive:true,force:true})}
});

test('binding failure prevents readiness and leaves a cleanup-only session',async()=>{
 const dir=temp(),inner=createRunnerJournal(dir,{kind:'postgres'}),calls=[];
 const journal={...inner,bindContainer(){throw Error('disk unavailable')}};
 const run=async(_cmd,args)=>{
  calls.push(args);if(args[0]==='context')return {code:0,output:endpoint};const sub=args[2];
  if(sub==='run')return {code:0,output:containerId};
  if(sub==='inspect')return {code:0,output:`${containerId} postgres-lab ${JSON.parse(readFileSync(join(dir,'pending.json'),'utf8')).name}`};
  if(sub==='rm')return {code:0,output:''};
  if(sub==='info'||sub==='image')return {code:0,output:''};throw Error(sub);
 };
 const lab=createDockerPostgres({journal,runCommand:run});
 try{
  const started=await lab.start(true);assert.equal(started.status,503);assert.equal(started.body.cleanupPending,true);assert.ok(started.body.session);
  assert.equal(inner.read().containerId,undefined);assert.equal((await lab.session(started.body.session)).body.cleanupPending,true);
  assert.equal(calls.some(a=>a[2]==='exec'||a[2]==='port'),false);
  assert.equal((await lab.stop(started.body.session)).status,200);assert.equal(existsSync(join(dir,'pending.json')),false);
 }finally{await lab.close();rmSync(dir,{recursive:true,force:true})}
});

test('a changed journal blocks deletion until its original record is restored',async()=>{
 const dir=temp(),j=createRunnerJournal(dir,{kind:'postgres'});let dockerName;const calls=[];
 const run=async(_cmd,args)=>{
  calls.push(args);if(args[0]==='context')return {code:0,output:endpoint};const sub=args[2];
  if(sub==='run'){dockerName=args[args.indexOf('--name')+1];return {code:0,output:containerId}}
  if(sub==='inspect')return {code:0,output:`${containerId} postgres-lab ${dockerName}`};
  if(sub==='exec')return {code:0,output:'ready'};if(sub==='port')return {code:0,output:'127.0.0.1:25432'};
  if(sub==='rm')return {code:0,output:''};return {code:0,output:''};
 };
 const lab=createDockerPostgres({journal:j,runCommand:run,createSql:()=>({close(){}})});
 try{
  const started=await lab.start(true);assert.equal(started.status,201);const original=readFileSync(join(dir,'pending.json'),'utf8');
  writeFileSync(join(dir,'pending.json'),JSON.stringify({version:2,endpoint,name:dockerName,containerId:otherId}));
  const stopped=await lab.stop(started.body.session);assert.equal(stopped.status,503);assert.equal(stopped.body.cleanupPending,true);
  assert.equal(calls.some(a=>a[2]==='rm'),false);
  writeFileSync(join(dir,'pending.json'),original);assert.equal((await lab.stop(started.body.session)).status,200);
 }finally{await lab.close();rmSync(dir,{recursive:true,force:true})}
});

test('recovery uses recorded ID after process death even when the name was changed',{skip:process.platform==='win32',timeout:20000},async()=>{
 const dir=temp();let child,exited;
 try{
  const script=`import {createRunnerJournal} from './server/runner-journal.js';import {createDockerPostgres} from './server/docker-postgres.js';
  const journal=createRunnerJournal(process.argv[1],{kind:'postgres'});
  const run=async(_cmd,args)=>{if(args[0]==='context')return {code:0,output:${JSON.stringify(endpoint)}};if(args[2]==='run')return {code:0,output:${JSON.stringify(containerId)}};if(args[2]==='inspect'){process.stdout.write('ID_BOUND\\n');return new Promise(()=>setInterval(()=>{},1000))}return {code:0,output:''}};
  const lab=createDockerPostgres({journal,runCommand:run});await lab.start(true);`;
  child=spawn(process.execPath,['--input-type=module','-e',script,dir],{cwd:process.cwd(),stdio:['ignore','pipe','pipe']});
  let out='',err='';child.stderr.on('data',b=>err+=b);
  exited=new Promise(resolve=>child.once('exit',(code,signal)=>resolve({code,signal})));
  const ready=new Promise((resolve,reject)=>{child.stdout.on('data',b=>{out+=b;if(out.includes('ID_BOUND'))resolve()});child.once('error',reject);child.once('exit',()=>reject(Error('child exited before binding: '+err)))});
  let timeout;try{await Promise.race([ready,new Promise((_,reject)=>timeout=setTimeout(()=>reject(Error('child startup timed out: '+err)),10000))])}finally{clearTimeout(timeout)}
  const record=JSON.parse(readFileSync(join(dir,'pending.json'),'utf8'));assert.equal(record.version,2);assert.equal(record.containerId,containerId);
  child.kill('SIGKILL');const exit=await exited;assert.equal(exit.signal,'SIGKILL');
  const calls=[],journal=createRunnerJournal(dir,{kind:'postgres'}),lab=createDockerPostgres({journal,runCommand:async(_cmd,args)=>{
   calls.push(args);const sub=args[2];if(sub==='inspect'){assert.equal(args.at(-1),containerId);return {code:0,output:`${containerId} postgres-lab ${record.name}`}}
   if(sub==='rm'){assert.equal(args[4],containerId);return {code:0,output:''}}throw Error('unexpected '+sub);
  }});
  try{assert.equal((await lab.status()).body.recoveryPending,true);assert.equal((await lab.recover(true)).status,200);assert.equal(journal.read(),null);assert.ok(calls.some(a=>a[2]==='rm'&&a[4]===containerId))}finally{await lab.close()}
 }finally{if(child&&child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await exited}rmSync(dir,{recursive:true,force:true})}
});

test('recovery never removes another container which has taken the old name',async()=>{
 const dir=temp(),j=createRunnerJournal(dir,{kind:'postgres'}),calls=[];
 assert.equal(j.acquire(),true);j.start(endpoint,name);j.bindContainer(endpoint,name,containerId);j.release();
 const lab=createDockerPostgres({journal:j,runCommand:async(_cmd,args)=>{
  calls.push(args);if(args[2]==='inspect'){assert.equal(args.at(-1),containerId);return {code:1,output:'not found'}}
  if(args[2]==='ps'){assert.ok(args.includes(`id=${containerId}`));return {code:0,output:''}}
  throw Error('unexpected '+args[2]);
 }});
 try{assert.equal((await lab.recover(true)).status,200);assert.equal(calls.some(a=>a[2]==='rm'),false);assert.equal(j.read(),null)}finally{await lab.close();rmSync(dir,{recursive:true,force:true})}
});

test('legacy journal explicitly warns that container identity is unbound',async()=>{
 const dir=temp(),j=createRunnerJournal(dir,{kind:'postgres'});assert.equal(j.acquire(),true);j.start(endpoint,name);j.release();
 const lab=createDockerPostgres({journal:j,runCommand:async()=>{throw Error('should not call Docker for journal status')}});
 try{let status=await lab.status();assert.equal(status.body.recoveryPending,true);assert.equal(status.body.identityUnbound,true);assert.match(status.body.message,/нет|не содержит ID/);
  assert.equal(j.acquire(),true);j.bindContainer(endpoint,name,containerId);j.release();status=await lab.status();assert.equal(status.body.recoveryPending,true);assert.equal(status.body.identityUnbound,undefined);
 }finally{await lab.close();rmSync(dir,{recursive:true,force:true})}
});

test('journal rejects invalid UTF-8 and oversized files without accepting them',()=>{
 const dir=temp(),j=createRunnerJournal(dir,{kind:'postgres'});
 try{writeFileSync(join(dir,'pending.json'),Buffer.from([0x7b,0x22,0xff,0x22,0x7d]));assert.throws(()=>j.read());writeFileSync(join(dir,'pending.json'),Buffer.alloc(4097,0x20));assert.throws(()=>j.read())}
 finally{j.close();rmSync(dir,{recursive:true,force:true})}
});

test('recovery retains a journal replaced while Docker inspection is pending',async()=>{
 const dir=temp(),j=createRunnerJournal(dir,{kind:'postgres'});assert.equal(j.acquire(),true);j.start(endpoint,name);j.bindContainer(endpoint,name,containerId);j.release();
 const changed=JSON.stringify({version:2,endpoint,name,containerId:otherId}),calls=[];
 const lab=createDockerPostgres({journal:j,runCommand:async(_cmd,args)=>{calls.push(args);if(args[2]==='inspect'){writeFileSync(join(dir,'pending.json'),changed);return {code:0,output:`${containerId} postgres-lab ${name}`}}throw Error('unexpected command')}});
 try{assert.equal((await lab.recover(true)).status,503);assert.equal(readFileSync(join(dir,'pending.json'),'utf8'),changed);assert.equal(calls.some(a=>a[2]==='rm'),false)}finally{await lab.close();rmSync(dir,{recursive:true,force:true})}
});

test('active cleanup retains a journal replaced during Docker removal',async()=>{
 const dir=temp(),j=createRunnerJournal(dir,{kind:'postgres'});let dockerName,changed;
 const lab=createDockerPostgres({journal:j,createSql:()=>({close(){}}),runCommand:async(_cmd,args)=>{
  if(args[0]==='context')return {code:0,output:endpoint};const sub=args[2];
  if(sub==='run'){dockerName=args[args.indexOf('--name')+1];return {code:0,output:containerId}}
  if(sub==='inspect')return {code:0,output:`${containerId} postgres-lab ${dockerName}`};
  if(sub==='exec')return {code:0,output:'ready'};if(sub==='port')return {code:0,output:'127.0.0.1:25432'};
  if(sub==='rm'){changed=JSON.stringify({version:2,endpoint,name:dockerName,containerId:otherId});writeFileSync(join(dir,'pending.json'),changed);return {code:0,output:''}}return {code:0,output:''};
 }});
 try{const started=await lab.start(true);assert.equal(started.status,201);const stopped=await lab.stop(started.body.session);assert.equal(stopped.status,503);assert.equal(stopped.body.cleanupPending,true);assert.equal(readFileSync(join(dir,'pending.json'),'utf8'),changed)}finally{await lab.close();rmSync(dir,{recursive:true,force:true})}
});
