import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,symlinkSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createPersistentRestoreJournal} from '../server/persistent-restore-journal.js';
const id='11111111-1111-4111-8111-111111111111',op='a'.repeat(32);
test('restore intent is exclusive, scoped to one database and compare-cleared',()=>{const dir=mkdtempSync(join(tmpdir(),'academy-pg-journal-'));try{const j=createPersistentRestoreJournal(dir);assert.equal(j.read(id),null);j.mark(id,op);assert.equal(j.read(id).pending,'academy_pending_'+op);assert.throws(()=>j.mark(id,'b'.repeat(32)));assert.throws(()=>j.clear(id,'b'.repeat(32)));assert.throws(()=>j.clear('22222222-2222-4222-8222-222222222222',op));assert.equal(j.read(id).operation,op);assert.ok(existsSync(join(dir,'restore-intent.json')));j.clear(id,op);assert.equal(j.read(id),null);j.clear(id,null)}finally{rmSync(dir,{recursive:true,force:true})}});
test('restore intent rejects a link without reading or modifying its target',t=>{const dir=mkdtempSync(join(tmpdir(),'academy-pg-journal-'));try{const target=join(dir,'keep');writeFileSync(target,'important');try{symlinkSync(target,join(dir,'restore-intent.json'))}catch(e){if(process.platform==='win32'&&['EPERM','EACCES'].includes(e.code)){t.skip('symlink privileges unavailable');return}throw e}const j=createPersistentRestoreJournal(dir);assert.throws(()=>j.read(id));assert.throws(()=>j.mark(id,op));assert.throws(()=>j.clear(id,null));assert.equal(readFileSync(target,'utf8'),'important')}finally{rmSync(dir,{recursive:true,force:true})}});
