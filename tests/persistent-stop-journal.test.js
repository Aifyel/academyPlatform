import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync,symlinkSync,unlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createPersistentStopJournal} from '../server/persistent-stop-journal.js';
const databaseId='12345678-1234-4234-8234-123456789abc',op='a'.repeat(32);

test('stop journal validates and clears only the exact operation',()=>{
 const dir=mkdtempSync(join(tmpdir(),'academy-stop-journal-')),journal=createPersistentStopJournal(dir),file=join(dir,'stop-intent.json');
 try{
  assert.equal(journal.read(databaseId),null);assert.throws(()=>journal.mark(databaseId,'bad'));journal.mark(databaseId,op);
  const raw=readFileSync(file,'utf8');assert.deepEqual(JSON.parse(raw),{version:1,databaseId,operation:op});
  assert.deepEqual(journal.read(databaseId),{operation:op});assert.throws(()=>journal.mark(databaseId,'b'.repeat(32)));
  assert.throws(()=>journal.read('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'));assert.throws(()=>journal.clear(databaseId,'b'.repeat(32)));assert.equal(readFileSync(file,'utf8'),raw);
  journal.clear(databaseId,op);assert.equal(journal.read(databaseId),null);assert.throws(()=>journal.clear(databaseId,op));
 }finally{rmSync(dir,{recursive:true,force:true})}
});

test('damaged, oversized and symbolic link stop intents are not read or cleared',()=>{
 const dir=mkdtempSync(join(tmpdir(),'academy-stop-journal-')),journal=createPersistentStopJournal(dir),file=join(dir,'stop-intent.json'),victim=join(dir,'victim');
 try{
  for(const data of [Buffer.from([0x7b,0xff,0x7d]),Buffer.alloc(513,32),Buffer.from(JSON.stringify({version:1,databaseId,operation:op,extra:true}))]){
   writeFileSync(file,data);assert.throws(()=>journal.read(databaseId));assert.throws(()=>journal.clear(databaseId,op));
  }
  unlinkSync(file);writeFileSync(victim,'keep');
  try{symlinkSync(victim,file)}catch(e){if(process.platform==='win32'&&['EPERM','EACCES'].includes(e.code))return;throw e}
  assert.throws(()=>journal.read(databaseId));assert.throws(()=>journal.clear(databaseId,op));assert.equal(readFileSync(victim,'utf8'),'keep');
 }finally{rmSync(dir,{recursive:true,force:true})}
});
