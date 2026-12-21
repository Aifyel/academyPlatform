import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createApp} from '../server/app.js';
import {importBackup} from '../server/backup.js';
import {readFileSync} from 'node:fs';
async function listen(app){await new Promise(r=>app.server.listen(0,'127.0.0.1',r));return `http://127.0.0.1:${app.server.address().port}`}
async function close(app){await new Promise(r=>app.server.close(r));await app.closeLabs();app.db.close()}
const send=(base,path,method,body,generation)=>fetch(base+path,{method,headers:{origin:base,'content-type':'application/json',...(generation?{'x-academy-data-generation':generation}:{})},body:JSON.stringify(body)});
test('restoring rotates generation atomically across app instances, rejects stale writes and preserves backup format',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'academy-generation-')),file=join(dir,'academy.db'),a=createApp(file),b=createApp(file),one=await listen(a),two=await listen(b);
 try{const old=(await (await fetch(one+'/api/backup/generation')).json()).generation;assert.match(old,/^[a-f0-9-]{36}$/);const backup=await (await fetch(one+'/api/backup')).json();assert.equal(backup.version,18);assert.equal(Object.hasOwn(backup.data,'academy_generation'),false);
 assert.equal((await send(one,'/api/notes/slices','PUT',{text:'до импорта',expectedUpdated:null},old)).status,200);assert.equal((await send(two,'/api/backup/import','POST',backup,old)).status,200);const current=(await (await fetch(two+'/api/backup/generation')).json()).generation;assert.notEqual(current,old);
 let res=await send(one,'/api/notes/slices','PUT',{text:'устаревшее',expectedUpdated:null},old);assert.equal(res.status,409);assert.equal(res.headers.get('x-academy-stale-data'),'1');assert.equal((await res.json()).staleData,true);assert.equal(a.db.prepare('SELECT count(*) AS n FROM notes').get().n,0);
 res=await send(one,'/api/backup/import','POST',backup,old);assert.equal(res.status,409);assert.equal((await res.json()).restoreNotStarted,true);assert.equal((await send(one,'/api/notes/slices','PUT',{text:'новое',expectedUpdated:null},current)).status,200);
 const exam=await fetch(one+'/api/exam-sessions',{headers:{'x-academy-data-generation':old}});assert.equal(exam.status,409);
 // Compatibility for existing API clients does not provide the generation guarantee.
 assert.equal((await send(one,'/api/bookmarks/slices','POST',{},null)).status,200)
 }finally{await close(a);await close(b);rmSync(dir,{recursive:true,force:true})}
});
test('failed import keeps generation and data; successful restart keeps the current generation',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'academy-generation-')),file=join(dir,'academy.db');let app=createApp(file),base=await listen(app);
 try{const old=(await (await fetch(base+'/api/backup/generation')).json()).generation;const backup=await (await fetch(base+'/api/backup')).json();const catalog=JSON.parse(readFileSync(new URL('../content/catalog.json',import.meta.url),'utf8'));assert.throws(()=>importBackup(app.db,backup,catalog,()=>{throw Error('snapshot failed')}),/snapshot failed/);assert.equal((await (await fetch(base+'/api/backup/generation')).json()).generation,old);assert.equal((await send(base,'/api/backup/import','POST',backup,old)).status,200);const current=(await (await fetch(base+'/api/backup/generation')).json()).generation;await close(app);app=createApp(file);base=await listen(app);assert.equal((await (await fetch(base+'/api/backup/generation')).json()).generation,current)}finally{await close(app);rmSync(dir,{recursive:true,force:true})}
});
test('v18 migration creates a safety snapshot before adding generation',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'academy-generation-migration-')),file=join(dir,'academy.db');let app=createApp(file),base=await listen(app);
 try{app.db.exec('DROP TABLE academy_generation; PRAGMA user_version=18');await close(app);app=createApp(file);base=await listen(app);assert.equal(app.db.prepare('PRAGMA user_version').get().user_version,19);const backups=readdirSync(join(dir,'backups'));assert.equal(backups.length,1);const snapshot=new DatabaseSync(join(dir,'backups',backups[0]),{readOnly:true});try{assert.equal(snapshot.prepare('PRAGMA user_version').get().user_version,18)}finally{snapshot.close()}
 }finally{await close(app);rmSync(dir,{recursive:true,force:true})}
});

test('v18 migration rejects an incompatible generation table without advancing the schema',async()=>{const {migrate}=await import('../server/database.js');const db=new DatabaseSync(':memory:');try{migrate(db);db.exec('DROP TABLE academy_generation; CREATE TABLE academy_generation (id TEXT); PRAGMA user_version=18');assert.throws(()=>migrate(db),/таблица поколения/);assert.equal(db.prepare('PRAGMA user_version').get().user_version,18)}finally{db.close()}});
test('generation-update failure rolls back replacement of all imported rows',async()=>{const app=createApp(':memory:'),base=await listen(app);try{const gen=(await (await fetch(base+'/api/backup/generation')).json()).generation,backup=await (await fetch(base+'/api/backup')).json();assert.equal((await send(base,'/api/notes/slices','PUT',{text:'не потерять',expectedUpdated:null},gen)).status,200);app.db.exec("CREATE TRIGGER fail_generation BEFORE UPDATE ON academy_generation BEGIN SELECT RAISE(ABORT,'test failure'); END");const r=await send(base,'/api/backup/import','POST',backup,gen);assert.equal(r.status,400);assert.equal((await (await fetch(base+'/api/backup/generation')).json()).generation,gen);assert.equal((await (await fetch(base+'/api/notes/slices')).json()).text,'не потерять')}finally{await close(app)}});
