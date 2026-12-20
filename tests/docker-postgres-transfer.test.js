import test from 'node:test';
import assert from 'node:assert/strict';
import {transferCommand,isPostgresArchive} from '../server/docker-postgres-transfer.js';

test('binary transfer preserves bytes and does not mix stderr into archive',async()=>{const input=Buffer.from([0,1,255,128,2]);const r=await transferCommand(process.execPath,['-e',"process.stderr.write('warning');process.stdin.pipe(process.stdout)"],{input});assert.equal(r.code,0);assert.deepEqual(r.output,input);assert.equal(isPostgresArchive(Buffer.from('PGDMPdata')),true);assert.equal(isPostgresArchive(input),false)});
test('oversize output is killed and never returned as a partial archive',async()=>{const r=await transferCommand(process.execPath,['-e',"process.stdout.write(Buffer.alloc(1024,1));"],{maxOutput:10});assert.equal(r.truncated,true);assert.equal(r.output,null)});
test('cancellation and timeout are reported, including cancellation before spawn',async()=>{const controller=new AbortController();controller.abort();let r=await transferCommand(process.execPath,['-e',''],{signal:controller.signal});assert.equal(r.started,false);assert.equal(r.aborted,true);r=await transferCommand(process.execPath,['-e','setInterval(()=>{},1000)'],{timeout:100});assert.equal(r.timedOut,true);assert.equal(r.code,null)});
