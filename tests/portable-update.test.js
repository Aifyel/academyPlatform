import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {applyPortableUpdate,inspectPortableUpdates,rollbackPortableUpdate} from '../server/portable-updater.js';

const sha=text=>createHash('sha256').update(text).digest('hex');
function makeProgram(dir,version,marker){
 mkdirSync(join(dir,'runtime'),{recursive:true});
 const node=`fake-node-${version}`;
 writeFileSync(join(dir,'runtime','node.exe'),node);
 writeFileSync(join(dir,'portable.json'),JSON.stringify({format:'go-backend-academy-portable',version:1,nodeVersion:'test',nodeSha256:sha(node),runnerImage:'golang:1.26'}));
 writeFileSync(join(dir,'package.json'),JSON.stringify({name:'go-backend-academy',version}));
 writeFileSync(join(dir,'marker.txt'),marker);
}
function setup(){
 const temp=mkdtempSync(join(tmpdir(),'academy-update-test-'));
 const install=join(temp,'program'),incoming=join(temp,'incoming'),backups=join(temp,'backups'),data=join(temp,'data');
 makeProgram(install,'1.0.0','old');makeProgram(incoming,'1.1.0','new');
 mkdirSync(data);writeFileSync(join(data,'keep.txt'),'user-data');
 const cleanup=()=>rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:100});
 return {temp,install,incoming,backups,data,cleanup};
}
const okVerify=async()=>{};
const marker=(dir)=>readFileSync(join(dir,'marker.txt'),'utf8');
const leftovers=(dir)=>readdirSync(dir).filter(n=>n.startsWith('.academy-'));
const realCopy=(src,dst)=>cpSync(src,dst,{recursive:true,errorOnExist:true,force:false});

test('update replaces the program, keeps a rollback copy and never touches user data',async()=>{
 const f=setup();try{
  const result=await applyPortableUpdate({installDir:f.install,newDir:f.incoming,backupRoot:f.backups,confirmed:true,verify:okVerify});
  assert.equal(result.phase,'completed');assert.equal(result.fromVersion,'1.0.0');assert.equal(result.toVersion,'1.1.0');
  assert.equal(marker(f.install),'new');
  assert.equal(marker(join(f.backups,result.operationId,'previous-program')),'old');
  assert.equal(readFileSync(join(f.data,'keep.txt'),'utf8'),'user-data');
  assert.deepEqual(leftovers(f.temp),[]);
  const ops=inspectPortableUpdates({backupRoot:f.backups});
  assert.equal(ops.length,1);assert.equal(ops[0].phase,'completed');assert.equal(ops[0].operationId,result.operationId);
 }finally{f.cleanup()}
});

test('failed verification automatically rolls back to the previous program',async()=>{
 const f=setup();try{
  await assert.rejects(applyPortableUpdate({installDir:f.install,newDir:f.incoming,backupRoot:f.backups,confirmed:true,verify:async()=>{throw Error('smoke failed')}}),/восстановлена автоматически/);
  assert.equal(marker(f.install),'old');
  assert.deepEqual(leftovers(f.temp),[]);
  const ops=inspectPortableUpdates({backupRoot:f.backups});
  assert.equal(ops.length,1);assert.equal(ops[0].phase,'rolled-back');assert.match(ops[0].error,/smoke failed/);
  // A rolled-back operation is terminal, so a corrected retry is allowed.
  makeProgram(f.incoming,'1.1.0','new-fixed');
  const retry=await applyPortableUpdate({installDir:f.install,newDir:f.incoming,backupRoot:f.backups,confirmed:true,verify:okVerify});
  assert.equal(marker(f.install),'new-fixed');assert.equal(retry.phase,'completed');
 }finally{f.cleanup()}
});

test('failed backup copy leaves the current program untouched and closes the journal as failed',async()=>{
 const f=setup();try{
  await assert.rejects(applyPortableUpdate({installDir:f.install,newDir:f.incoming,backupRoot:f.backups,confirmed:true,verify:okVerify,copy:(src,dst)=>{if(String(dst).includes('previous-program'))throw Error('disk full');realCopy(src,dst)}}),/Текущая программа не изменена/);
  assert.equal(marker(f.install),'old');
  const ops=inspectPortableUpdates({backupRoot:f.backups});
  assert.equal(ops.length,1);assert.equal(ops[0].phase,'failed');
  assert.equal(existsSync(join(f.backups,ops[0].operationId,'previous-program')),false);
 }finally{f.cleanup()}
});

test('update requires confirmation and rejects same, older, incomplete or tampered programs before any mutation',async()=>{
 const f=setup();try{
  await assert.rejects(applyPortableUpdate({installDir:f.install,newDir:f.incoming,backupRoot:f.backups,verify:okVerify}),/Подтвердите, что программа остановлена/);
  assert.equal(existsSync(f.backups),false);
  await assert.rejects(applyPortableUpdate({installDir:f.install,newDir:f.install,backupRoot:f.backups,confirmed:true,verify:okVerify}),/не новее/);
  makeProgram(f.incoming,'0.9.0','older');
  await assert.rejects(applyPortableUpdate({installDir:f.install,newDir:f.incoming,backupRoot:f.backups,confirmed:true,verify:okVerify}),/не новее/);
  makeProgram(f.incoming,'1.1.0','new');writeFileSync(join(f.incoming,'BUILD_INCOMPLETE.txt'),'no');
  await assert.rejects(applyPortableUpdate({installDir:f.install,newDir:f.incoming,backupRoot:f.backups,confirmed:true,verify:okVerify}),/сборка не завершена/);
  rmSync(join(f.incoming,'BUILD_INCOMPLETE.txt'));
  writeFileSync(join(f.incoming,'runtime','node.exe'),'tampered');
  await assert.rejects(applyPortableUpdate({installDir:f.install,newDir:f.incoming,backupRoot:f.backups,confirmed:true,verify:okVerify}),/не совпадает/);
  assert.equal(marker(f.install),'old');assert.equal(existsSync(f.backups),false);
 }finally{f.cleanup()}
});

test('an unfinished or corrupt operation journal blocks further updates',async()=>{
 const f=setup();try{
  const stuck=join(f.backups,'op-stuck');mkdirSync(stuck,{recursive:true});
  writeFileSync(join(stuck,'journal.json'),JSON.stringify({version:1,operationId:'op-stuck',phase:'verifying',created:'x',updated:'x'}));
  await assert.rejects(applyPortableUpdate({installDir:f.install,newDir:f.incoming,backupRoot:f.backups,confirmed:true,verify:okVerify}),/не завершена/);
  assert.equal(marker(f.install),'old');
  writeFileSync(join(stuck,'journal.json'),'not json');
  const ops=inspectPortableUpdates({backupRoot:f.backups});
  assert.equal(ops[0].phase,'corrupt');
  await assert.rejects(applyPortableUpdate({installDir:f.install,newDir:f.incoming,backupRoot:f.backups,confirmed:true,verify:okVerify}),/повреждённая запись/);
  assert.equal(marker(f.install),'old');
 }finally{f.cleanup()}
});

test('explicit rollback restores the previous program once and refuses a second rollback',async()=>{
 const f=setup();try{
  const applied=await applyPortableUpdate({installDir:f.install,newDir:f.incoming,backupRoot:f.backups,confirmed:true,verify:okVerify});
  assert.equal(marker(f.install),'new');
  const rolled=await rollbackPortableUpdate({installDir:f.install,backupRoot:f.backups,operationId:applied.operationId,confirmed:true,verify:okVerify});
  assert.equal(rolled.phase,'rollback-completed');assert.equal(rolled.toVersion,'1.0.0');
  assert.equal(marker(f.install),'old');
  assert.deepEqual(leftovers(f.temp),[]);
  await assert.rejects(rollbackPortableUpdate({installDir:f.install,backupRoot:f.backups,operationId:applied.operationId,confirmed:true,verify:okVerify}),/нельзя откатить/);
  await assert.rejects(rollbackPortableUpdate({installDir:f.install,backupRoot:f.backups,operationId:'op-missing',confirmed:true,verify:okVerify}),/не найдена/);
  assert.equal(marker(f.install),'old');
 }finally{f.cleanup()}
});

test('rollback keeps the current program when its verification fails',async()=>{
 const f=setup();try{
  const applied=await applyPortableUpdate({installDir:f.install,newDir:f.incoming,backupRoot:f.backups,confirmed:true,verify:okVerify});
  await assert.rejects(rollbackPortableUpdate({installDir:f.install,backupRoot:f.backups,operationId:applied.operationId,confirmed:true,verify:async()=>{throw Error('bad old')}}),/текущая версия восстановлена/);
  assert.equal(marker(f.install),'new');
  const ops=inspectPortableUpdates({backupRoot:f.backups});
  assert.equal(ops[0].phase,'completed');
 }finally{f.cleanup()}
});

test('swap failure restores the previous program and reports it',async()=>{
 const f=setup();try{
  let renames=0;
  const flaky=(src,dst)=>{renames++;if(src.endsWith(`.academy-next-${''}`)||String(src).includes('.academy-next-'))throw Error('rename denied');return renameSync(src,dst)};
  await assert.rejects(applyPortableUpdate({installDir:f.install,newDir:f.incoming,backupRoot:f.backups,confirmed:true,verify:okVerify,rename:flaky}),/Предыдущая версия восстановлена/);
  assert.equal(marker(f.install),'old');
  assert.deepEqual(leftovers(f.temp),[]);
  const ops=inspectPortableUpdates({backupRoot:f.backups});
  assert.equal(ops[0].phase,'failed');
 }finally{f.cleanup()}
});

test('update launcher wires the bundled runtime to the updater CLI',()=>{
 const script=readFileSync(new URL('../Update-Academy.cmd',import.meta.url),'utf8');
 assert.match(script,/runtime\\node\.exe/);assert.match(script,/scripts\\update-portable\.js/);assert.match(script,/--install "%~dp0\."/);
 const cli=readFileSync(new URL('../scripts/update-portable.js',import.meta.url),'utf8');
 assert.match(cli,/applyPortableUpdate/);assert.match(cli,/rollbackPortableUpdate/);assert.match(cli,/confirmed-stopped/);
 assert.ok(randomUUID());
});
