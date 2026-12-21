import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDockerPostgres} from '../server/docker-postgres.js';
import {createRunnerJournal} from '../server/runner-journal.js';

const ownID='a'.repeat(64), otherID='b'.repeat(64);
function fakeDocker(){
 let name='',owner='postgres-lab',exists=false,inspectMode='normal',rmMode='success',nameReplaced=false,runFail=false,runOutput=ownID,runTruncated=false;const calls=[];
 const ok=(output='')=>({code:0,output}),bad=()=>({code:1,output:'error'});
 return {
  calls,get name(){return name},get exists(){return exists},get nameReplaced(){return nameReplaced},
  setOwner(v){owner=v},setInspect(v){inspectMode=v},setRemove(v){rmMode=v},setExists(v){exists=v},setRunFail(v){runFail=v},setRunOutput(v){runOutput=v},setRunTruncated(v){runTruncated=v},
  async run(_program,args){
   calls.push(args);
   if(args[0]==='context')return ok('unix:///var/run/docker.sock');
   const sub=args.slice(2);
   if(sub[0]==='info'||sub[0]==='image'||sub[0]==='exec')return ok('ready');
   if(sub[0]==='port')return ok('127.0.0.1:25432\n');
   if(sub[0]==='run'){
    name=sub[sub.indexOf('--name')+1];assert.ok(sub.includes('academy.component=postgres-lab'));assert.ok(sub.includes(`academy.session=${name}`));
    if(runFail)return bad();exists=true;return {...ok(runOutput),truncated:runTruncated};
   }
   if(sub[0]==='inspect'){
    if(inspectMode==='timeout')return {code:null,timedOut:true,output:''};
    if(inspectMode==='malformed')return ok('unexpected output');
    if(inspectMode==='wrong-id')return ok(`${otherID} postgres-lab ${name}\n`);
    if(!exists)return bad();
    if(sub[2].includes('.State.Running'))return sub[3]===ownID?ok('true'):bad();
    const target=sub[3];if(nameReplaced&&target===name)return ok(`${otherID} other ${name}\n`);
    if(target!==name&&target!==ownID)return bad();
    return ok(`${ownID} ${owner} ${name}\n`);
   }
   if(sub[0]==='rm'){
    assert.equal(sub[2],ownID,'must use inspected ID rather than a replaceable name');
    if(rmMode==='swap-name'){nameReplaced=true;exists=false;return ok()}
    if(rmMode==='renamed-and-failed'){nameReplaced=true;return bad()}
    if(rmMode==='failed')return bad();exists=false;return ok();
   }
   if(sub[0]==='ps'){
    const filter=sub[sub.indexOf('--filter')+1];
    if(filter.startsWith('id=')){assert.equal(filter,`id=${ownID}`);assert.ok(sub.includes('--no-trunc'));return ok(exists?ownID+'\n':'')}
    if(filter.startsWith('name='))return ok(exists&&!nameReplaced?name+'\n':'');
   }
   throw Error('unexpected Docker command '+JSON.stringify(sub));
  }
 };
}
const sql=()=>({close(){}});
async function clean(lab,fake){fake.setOwner('postgres-lab');fake.setInspect('normal');fake.setRemove('success');await lab.close()}

test('active stop refuses mismatched labels and preserves journal until owned container is removed',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'academy-pg-owner-'));const fake=fakeDocker(),journal=createRunnerJournal(dir,{kind:'postgres'}),lab=createDockerPostgres({runCommand:fake.run,journal,createSql:sql});
 try{
  const started=await lab.start(true);assert.equal(started.status,201);fake.setOwner('other');
  const stopped=await lab.stop(started.body.session);assert.equal(stopped.status,503);assert.equal(stopped.body.cleanupPending,true);
  assert.equal(fake.calls.some(a=>a[2]==='rm'),false);assert.equal(fake.exists,true);assert.ok(existsSync(join(dir,'pending.json')));
  assert.equal((await lab.start(true)).status,409);
  fake.setOwner('postgres-lab');assert.equal((await lab.stop(started.body.session)).status,200);assert.equal(fake.exists,false);assert.equal(existsSync(join(dir,'pending.json')),false);
 }finally{await clean(lab,fake);rmSync(dir,{recursive:true,force:true})}
});

test('name replacement between inspection and removal cannot redirect deletion',async()=>{
 const fake=fakeDocker(),lab=createDockerPostgres({runCommand:fake.run,createSql:sql});
 try{
  const started=await lab.start(true);assert.equal(started.status,201);fake.setRemove('swap-name');
  assert.equal((await lab.stop(started.body.session)).status,200);assert.equal(fake.nameReplaced,true);
  const removal=fake.calls.find(a=>a[2]==='rm');assert.equal(removal[4],ownID);assert.notEqual(removal[4],fake.name);assert.notEqual(removal[4],otherID);
 }finally{await clean(lab,fake)}
});

test('failed removal checks original ID, not an empty list for the old name',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'academy-pg-id-'));const fake=fakeDocker(),journal=createRunnerJournal(dir,{kind:'postgres'}),lab=createDockerPostgres({runCommand:fake.run,journal,createSql:sql});
 try{
  const started=await lab.start(true);fake.setRemove('renamed-and-failed');
  const stopped=await lab.stop(started.body.session);assert.equal(stopped.status,503);assert.equal(stopped.body.cleanupPending,true);
  assert.equal(fake.exists,true);assert.ok(existsSync(join(dir,'pending.json')));
  const list=fake.calls.find(a=>a[2]==='ps');assert.ok(list.includes(`id=${ownID}`));assert.ok(list.includes('--no-trunc'));
  fake.setRemove('success');assert.equal((await lab.stop(started.body.session)).status,200);assert.equal(existsSync(join(dir,'pending.json')),false);
 }finally{await clean(lab,fake);rmSync(dir,{recursive:true,force:true})}
});

test('malformed inspection or timed-out inspection with a present name fail closed',async()=>{
 for(const mode of ['malformed','timeout','wrong-id']){
  const fake=fakeDocker(),lab=createDockerPostgres({runCommand:fake.run,createSql:sql});
  try{
   const started=await lab.start(true);fake.setInspect(mode);
   const stopped=await lab.stop(started.body.session);assert.equal(stopped.status,503);assert.equal(stopped.body.cleanupPending,true);
   assert.equal(fake.calls.some(a=>a[2]==='rm'),false);assert.equal(fake.exists,true);
  }finally{await clean(lab,fake)}
 }
});

test('failed start with no container can clear its journal only after an empty successful list',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'academy-pg-absent-'));const fake=fakeDocker();fake.setRunFail(true);
 const journal=createRunnerJournal(dir,{kind:'postgres'}),lab=createDockerPostgres({runCommand:fake.run,journal,createSql:sql});
 try{
  const started=await lab.start(true);assert.equal(started.status,503);assert.equal(started.body.cleanupPending,false);
  assert.equal(existsSync(join(dir,'pending.json')),false);assert.equal(fake.calls.some(a=>a[2]==='rm'),false);
  assert.ok(fake.calls.some(a=>a[2]==='ps'&&a.some(x=>x.startsWith('name=^/'))));
 }finally{await lab.close();rmSync(dir,{recursive:true,force:true})}
});

test('failed stop quarantines session operations and credentials until cleanup succeeds',async()=>{
 const fake=fakeDocker();let sqlCalls=0,transfers=0,closed=0;
 const lab=createDockerPostgres({runCommand:fake.run,createSql:()=>({run:async()=>{sqlCalls++;return {status:200}},reset:()=>{sqlCalls++;return {status:200}},close(){closed++}}),runTransfer:async()=>{transfers++;return {code:0,output:Buffer.from('PGDMPdata')}}});
 try{
  const started=await lab.start(true),token=started.body.session;fake.setOwner('other');
  const stopped=await lab.stop(token);assert.equal(stopped.status,503);assert.equal(closed,1);
  const session=await lab.session(token);assert.equal(session.status,200);assert.equal(session.body.cleanupPending,true);assert.equal(session.body.password,undefined);assert.equal(session.body.port,undefined);
  for(const response of [await lab.query(token,'A','SELECT 1'),await lab.reset(token,'A'),await lab.archive(token),await lab.restore(token,Buffer.from('PGDMPdata'),true)]){
   assert.equal(response.status,409);assert.equal(response.body.cleanupPending,true);
  }
  assert.equal(sqlCalls,0);assert.equal(transfers,0);
  fake.setOwner('postgres-lab');assert.equal((await lab.stop(token)).status,200);assert.equal((await lab.session(token)).status,410);
 }finally{await clean(lab,fake)}
});

test('uncertain failed start exposes a cleanup-only session without credentials',async()=>{
 const fake=fakeDocker();fake.setRunFail(true);fake.setInspect('malformed');
 const lab=createDockerPostgres({runCommand:fake.run,createSql:sql});
 try{
  const started=await lab.start(true);assert.equal(started.status,503);assert.equal(started.body.cleanupPending,true);assert.ok(started.body.session);
  const session=await lab.session(started.body.session);assert.equal(session.status,200);assert.equal(session.body.cleanupPending,true);assert.equal(session.body.password,undefined);
  fake.setInspect('normal');assert.equal((await lab.stop(started.body.session)).status,200);
 }finally{await clean(lab,fake)}
});

test('active session pins readiness, status and transfer operations to the returned container ID',async()=>{
 const fake=fakeDocker();const transfers=[];
 const lab=createDockerPostgres({runCommand:fake.run,createSql:()=>({close(){}}),runTransfer:async(_program,args)=>{transfers.push(args);return {code:0,output:Buffer.from('PGDMPdata')}}});
 try{
  const started=await lab.start(true);assert.equal(started.status,201);
  assert.ok(fake.calls.some(a=>a[2]==='exec'&&a[3]===ownID));assert.ok(fake.calls.some(a=>a[2]==='port'&&a[3]===ownID));
  assert.equal((await lab.session(started.body.session)).status,200);
  assert.ok(fake.calls.some(a=>a[2]==='inspect'&&a.at(-1)===ownID));
  assert.equal((await lab.archive(started.body.session)).status,200);
  assert.equal((await lab.restore(started.body.session,Buffer.from('PGDMPdata'),true)).status,200);
  assert.equal(transfers.length,2);assert.ok(transfers.every(args=>args.includes(ownID)&&!args.includes(fake.name)));
  assert.equal((await lab.stop(started.body.session)).status,200);
 }finally{await clean(lab,fake)}
});

test('successful start without an unambiguous container ID enters cleanup-only mode',async()=>{
 for(const mode of ['missing','duplicate','truncated']){
  const fake=fakeDocker();if(mode==='missing')fake.setRunOutput('warning without container ID');if(mode==='duplicate')fake.setRunOutput(ownID+'\n'+otherID);if(mode==='truncated')fake.setRunTruncated(true);
  const lab=createDockerPostgres({runCommand:fake.run,createSql:sql});
  try{
   const started=await lab.start(true);assert.equal(started.status,503);assert.equal(started.body.cleanupPending,true);assert.ok(started.body.session);
   assert.equal(fake.calls.some(a=>a[2]==='exec'),false);assert.equal(fake.calls.some(a=>a[2]==='rm'),false);
   const session=await lab.session(started.body.session);assert.equal(session.body.cleanupPending,true);assert.equal(session.body.password,undefined);
   assert.equal((await lab.stop(started.body.session)).status,200);
  }finally{await clean(lab,fake)}
 }
});

test('startup refuses to contact a container whose reported identity or labels do not match',async()=>{
 for(const mode of ['wrong-owner','wrong-id','timeout']){
  const fake=fakeDocker();if(mode==='wrong-owner')fake.setOwner('other');else fake.setInspect(mode);
  const lab=createDockerPostgres({runCommand:fake.run,createSql:sql});
  try{
   const started=await lab.start(true);assert.equal(started.status,503);assert.equal(started.body.cleanupPending,true);assert.ok(started.body.session);
   assert.equal(fake.calls.some(a=>a[2]==='exec'||a[2]==='port'||a[2]==='rm'),false);
   assert.equal((await lab.session(started.body.session)).body.cleanupPending,true);
   fake.setOwner('postgres-lab');fake.setInspect('normal');assert.equal((await lab.stop(started.body.session)).status,200);
  }finally{await clean(lab,fake)}
 }
});
