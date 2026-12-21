import test from 'node:test';
import assert from 'node:assert/strict';
import {transferCommand,isPostgresArchive} from '../server/docker-postgres-transfer.js';

test('binary transfer preserves bytes and does not mix stderr into archive',async()=>{const input=Buffer.from([0,1,255,128,2]);const r=await transferCommand(process.execPath,['-e',"process.stderr.write('warning');process.stdin.pipe(process.stdout)"],{input});assert.equal(r.code,0);assert.deepEqual(r.output,input);assert.equal(isPostgresArchive(Buffer.from('PGDMPdata')),true);assert.equal(isPostgresArchive(input),false)});
test('oversize output is killed and never returned as a partial archive',async()=>{const r=await transferCommand(process.execPath,['-e',"process.stdout.write(Buffer.alloc(1024,1));"],{maxOutput:10});assert.equal(r.truncated,true);assert.equal(r.output,null)});
test('cancellation and timeout are reported, including cancellation before spawn',async()=>{const controller=new AbortController();controller.abort();let r=await transferCommand(process.execPath,['-e',''],{signal:controller.signal});assert.equal(r.started,false);assert.equal(r.aborted,true);r=await transferCommand(process.execPath,['-e','setInterval(()=>{},1000)'],{timeout:100});assert.equal(r.timedOut,true);assert.equal(r.code,null)});

test('timeout escalates after a child ignores graceful termination',{skip:process.platform==='win32',timeout:10000},async()=>{
 const {mkdtempSync,existsSync,readFileSync,rmSync}=await import('node:fs');const {join}=await import('node:path');const {tmpdir}=await import('node:os');const dir=mkdtempSync(join(tmpdir(),'academy-transfer-')),marker=join(dir,'pid');const controller=new AbortController();let op;
 try{
  const script="process.on('SIGTERM',()=>{});require('node:fs').writeFileSync(process.argv[1],String(process.pid));setInterval(()=>{},1000)";
  op=transferCommand(process.execPath,['-e',script,marker],{timeout:8000,signal:controller.signal});
  const deadline=Date.now()+5000;while(!existsSync(marker)&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,25));assert.ok(existsSync(marker),'child did not start');const pid=Number(readFileSync(marker,'utf8'));controller.abort();const result=await op;assert.equal(result.aborted,true);assert.equal(result.code,null);assert.throws(()=>process.kill(pid,0),e=>e.code==='ESRCH');
 }finally{controller.abort();await op;rmSync(dir,{recursive:true,force:true})}
});

test('timeout does not wait indefinitely on pipes inherited by a child of an exited command',{timeout:10000},async()=>{
 const script="const c=require('node:child_process').spawn(process.execPath,['-e','setTimeout(()=>{},3000)'],{stdio:'inherit'});c.unref()";const start=Date.now();const result=await transferCommand(process.execPath,['-e',script],{timeout:600});assert.equal(result.timedOut,true);assert.ok(Date.now()-start<2500,'inherited pipes prevented timeout');
});
