import {mockRunner,withOwnedInspect} from './fixtures/mock-runner-docker.js';
const createDockerRunner=mockRunner(realCreateDockerRunner);
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {access,readFile} from 'node:fs/promises';
import {loadExercise,validateExerciseRegistry} from '../server/exercise-registry.js';
import {createDockerRunner as realCreateDockerRunner} from '../server/runner.js';
function fixture(){
 const root=mkdtempSync(join(tmpdir(),'academy-registry-'));const dir=join(root,'second');mkdirSync(dir);
 const catalog={lessons:[{id:'second-lesson',exercises:[{id:'second'}]}]};
 const manifest={version:1,id:'second',openTests:['TestOpen'],hiddenTests:['TestHidden']};
 const write=()=>writeFileSync(join(dir,'manifest.json'),JSON.stringify(manifest));write();
 writeFileSync(join(dir,'open_test.go'),'package solution\nfunc TestOpen(t *testing.T) {}\n');writeFileSync(join(dir,'hidden_test.go'),'package solution\nfunc TestHidden(t *testing.T) {}\n');
 return {root,dir,catalog,manifest,write,cleanup:()=>rmSync(root,{recursive:true,force:true})};
}
test('registry validates IDs, manifests and required test files',()=>{const f=fixture();try{
 assert.deepEqual(validateExerciseRegistry(f.catalog,f.root),[]);assert.deepEqual(loadExercise('second',f.catalog,f.root).openTests,['TestOpen']);
 assert.throws(()=>loadExercise('../second',f.catalog,f.root));assert.throws(()=>loadExercise('playground',f.catalog,f.root));assert.throws(()=>loadExercise('unknown',f.catalog,f.root));
 f.manifest.hiddenTests=['TestOpen'];f.write();assert.throws(()=>loadExercise('second',f.catalog,f.root),/описание/);
 f.manifest.hiddenTests=['TestMissing'];f.write();assert.throws(()=>loadExercise('second',f.catalog,f.root),/не найдены/);
 f.manifest.hiddenTests=['TestHidden'];f.write();rmSync(join(f.dir,'hidden_test.go'));assert.equal(validateExerciseRegistry(f.catalog,f.root).length,1);
}finally{f.cleanup()}});
test('registry refuses symlinks that escape the exercise directory',()=>{const f=fixture();try{
 const external=join(f.root,'outside.go');writeFileSync(external,'func TestHidden(t *testing.T) {}');rmSync(join(f.dir,'hidden_test.go'));
 try{symlinkSync(external,join(f.dir,'hidden_test.go'))}catch(e){if(['EPERM','EACCES','ENOSYS'].includes(e.code))return;throw e}
 assert.throws(()=>loadExercise('second',f.catalog,f.root),/выходит/);
}finally{f.cleanup()}});
test('runner stages a catalog-defined exercise and requires each configured test',async()=>{const f=fixture();let calls=0;let expectHidden=false,passHidden=false;try{
 const runner=createDockerRunner({catalog:f.catalog,exerciseRoot:f.root,runCommand:async(cmd,args)=>{
  calls++;if(args[0]==='context')return {code:0,output:'unix:///var/run/docker.sock'};
  const command=args.slice(2);if(command[0]==='run'){
   const work=command.find(x=>x.startsWith('type=bind,')).match(/src=(.*),dst=\/work,readonly/)[1];
   assert.match(await readFile(join(work,'open_test.go'),'utf8'),/TestOpen/);
   if(expectHidden)assert.match(await readFile(join(work,'hidden_test.go'),'utf8'),/TestHidden/);else await assert.rejects(access(join(work,'hidden_test.go')));
   const events=[{Action:'pass',Test:'TestOpen'},...(passHidden?[{Action:'pass',Test:'TestHidden'}]:[]),{Action:'pass',Package:'academy.local/solution'}];return {code:0,output:events.map(JSON.stringify).join('\n')};
  }return {code:0,output:''};
 }});
 assert.equal((await runner.run({exercise:'second',code:'package solution',mode:'open'})).status,'Accepted');
 // A full run that only reports the open test must never be accepted.
 expectHidden=true;passHidden=false;let result=await runner.run({exercise:'second',code:'package solution',mode:'full'});assert.equal(result.status,'Internal Error');
 passHidden=true;assert.equal((await runner.run({exercise:'second',code:'package solution',mode:'full'})).status,'Accepted');
 const before=calls;assert.equal((await runner.run({exercise:'../second',code:'x',mode:'full'})).status,'Internal Error');assert.equal(calls,before);
 f.manifest.openTests=[];f.write();assert.equal((await runner.run({exercise:'second',code:'x',mode:'open'})).status,'Internal Error');assert.equal(calls,before);
}finally{f.cleanup()}});
