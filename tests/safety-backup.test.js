import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readdirSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createApp} from '../server/app.js';
import {importBackup} from '../server/backup.js';
import {createSafetyBackup} from '../server/local-backup.js';
async function open(path){const app=createApp(path);await new Promise(r=>app.server.listen(0,'127.0.0.1',r));return {...app,base:`http://127.0.0.1:${app.server.address().port}`,close:async()=>{await new Promise(r=>app.server.close(r));app.db.close()}}}
async function req(url,method='GET',data){const r=await fetch(url,{method,headers:data?{'content-type':'application/json'}:{},body:data?JSON.stringify(data):undefined});return {status:r.status,data:await r.json()}}
async function putNote(base,id,text){const current=await req(base+'/api/notes/'+id);return req(base+'/api/notes/'+id,'PUT',{text,expectedUpdated:current.data.updated})}
test('import snapshots the previous state',async()=>{const dir=mkdtempSync(join(tmpdir(),'academy-snapshot-'));const app=await open(join(dir,'academy.db'));try{
 await putNote(app.base,'slices','snapshot text');const payload=(await req(app.base+'/api/backup')).data;await putNote(app.base,'slices','current text');
 const r=await req(app.base+'/api/backup/import','POST',payload);assert.equal(r.status,200);assert.equal((await req(app.base+'/api/state')).data.notes[0].text,'snapshot text');
 const files=readdirSync(join(dir,'backups'));assert.equal(files.length,1);const backup=new DatabaseSync(join(dir,'backups',files[0]),{readOnly:true});try{assert.equal(backup.prepare('SELECT text FROM notes').get().text,'current text')}finally{backup.close()}
}finally{await app.close();rmSync(dir,{recursive:true,force:true})}});
test('backup failure prevents import and preserves data',async()=>{const dir=mkdtempSync(join(tmpdir(),'academy-snapshot-'));const app=await open(join(dir,'academy.db'));try{
 await putNote(app.base,'slices','old');const snapshot=(await req(app.base+'/api/backup')).data;await putNote(app.base,'slices','keep');writeFileSync(join(dir,'backups'),'not a folder');
 assert.equal((await req(app.base+'/api/backup/import','POST',snapshot)).status,400);assert.equal((await req(app.base+'/api/state')).data.notes[0].text,'keep');
}finally{await app.close();rmSync(dir,{recursive:true,force:true})}});
test('migration snapshots existing database before update',async()=>{const dir=mkdtempSync(join(tmpdir(),'academy-upgrade-'));const file=join(dir,'academy.db');const db=new DatabaseSync(file);db.exec("CREATE TABLE notes(lesson TEXT PRIMARY KEY,text TEXT NOT NULL,updated TEXT NOT NULL); INSERT INTO notes VALUES('slices','keep','now'); CREATE TABLE progress(lesson TEXT PRIMARY KEY,completed INTEGER NOT NULL DEFAULT 0,quiz_passed INTEGER NOT NULL DEFAULT 0,updated TEXT NOT NULL); CREATE TABLE drafts(exercise TEXT PRIMARY KEY,code TEXT NOT NULL,version INTEGER NOT NULL,updated TEXT NOT NULL); CREATE TABLE bookmarks(lesson TEXT PRIMARY KEY); CREATE TABLE reviews(lesson TEXT PRIMARY KEY,due TEXT NOT NULL,interval_index INTEGER NOT NULL DEFAULT 0); CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL); PRAGMA user_version=1");db.close();
 const app=await open(file);try{assert.equal(app.db.prepare('PRAGMA user_version').get().user_version,16);assert.equal(app.db.prepare('SELECT text FROM notes').get().text,'keep');const backups=readdirSync(join(dir,'backups'));assert.equal(backups.length,1);const saved=new DatabaseSync(join(dir,'backups',backups[0]),{readOnly:true});try{assert.equal(saved.prepare('PRAGMA user_version').get().user_version,1)}finally{saved.close()}}finally{await app.close();rmSync(dir,{recursive:true,force:true})}
});
test('version 4 migration snapshots existing data',async()=>{const dir=mkdtempSync(join(tmpdir(),'academy-v4-'));const file=join(dir,'academy.db');let app=await open(file);try{
 await putNote(app.base,'slices','v4 data');app.db.exec('DROP TABLE diagnostic_attempts; PRAGMA user_version=4');await app.close();app=await open(file);
 assert.equal(app.db.prepare('PRAGMA user_version').get().user_version,16);assert.equal(app.db.prepare('SELECT text FROM notes').get().text,'v4 data');const files=readdirSync(join(dir,'backups'));assert.equal(files.length,1);const saved=new DatabaseSync(join(dir,'backups',files[0]),{readOnly:true});try{assert.equal(saved.prepare('PRAGMA user_version').get().user_version,4)}finally{saved.close()}
}finally{await app.close();rmSync(dir,{recursive:true,force:true})}});
test('version 5 database receives a safety snapshot before exam session migration',async()=>{const dir=mkdtempSync(join(tmpdir(),'academy-v5-'));const file=join(dir,'academy.db');let app=await open(file);try{
 await putNote(app.base,'slices','before v6');app.db.exec('DROP TABLE exam_sessions; PRAGMA user_version=5');await app.close();app=await open(file);
 assert.equal(app.db.prepare('PRAGMA user_version').get().user_version,16);assert.equal(app.db.prepare('SELECT text FROM notes').get().text,'before v6');const files=readdirSync(join(dir,'backups'));assert.equal(files.length,1);const saved=new DatabaseSync(join(dir,'backups',files[0]),{readOnly:true});try{assert.equal(saved.prepare('PRAGMA user_version').get().user_version,5)}finally{saved.close()}
}finally{await app.close();rmSync(dir,{recursive:true,force:true})}});

test('import holds writer lock between safety snapshot and replacement',async()=>{const dir=mkdtempSync(join(tmpdir(),'academy-import-lock-'));const file=join(dir,'academy.db');const app=await open(file);const other=new DatabaseSync(file);try{
 await putNote(app.base,'slices','from backup');const snapshot=(await req(app.base+'/api/backup')).data;await putNote(app.base,'slices','before import');
 const catalog=JSON.parse(readFileSync(new URL('../content/catalog.json',import.meta.url),'utf8'));let saved;
 importBackup(app.db,snapshot,catalog,()=>{assert.throws(()=>other.prepare("UPDATE notes SET text='concurrent' WHERE lesson='slices'").run(),/locked|busy/i);saved=createSafetyBackup(app.db,file,'import',{separateConnection:true})});
 const safety=new DatabaseSync(saved,{readOnly:true});try{assert.equal(safety.prepare("SELECT text FROM notes WHERE lesson='slices'").get().text,'before import')}finally{safety.close()}
 assert.equal(other.prepare("SELECT text FROM notes WHERE lesson='slices'").get().text,'from backup');other.prepare("UPDATE notes SET text='after import' WHERE lesson='slices'").run();
}finally{other.close();await app.close();rmSync(dir,{recursive:true,force:true})}});

test('version 6 review migration creates a safety snapshot and preserves schedule',async()=>{const dir=mkdtempSync(join(tmpdir(),'academy-v6-review-'));const file=join(dir,'academy.db');let app=await open(file);try{
 await req(app.base+'/api/lessons/functions/complete','POST',{});const prior=(await req(app.base+'/api/state')).data.reviews[0];app.db.exec('DROP TABLE review_events; ALTER TABLE reviews DROP COLUMN revision; PRAGMA user_version=6');await app.close();app=await open(file);
 const after=(await req(app.base+'/api/state')).data.reviews[0];assert.equal(after.due,prior.due);assert.equal(after.interval_index,prior.interval_index);assert.equal(after.revision,0);assert.deepEqual((await req(app.base+'/api/review-events')).data,[]);
 const files=readdirSync(join(dir,'backups'));assert.equal(files.length,1);const saved=new DatabaseSync(join(dir,'backups',files[0]),{readOnly:true});try{assert.equal(saved.prepare('PRAGMA user_version').get().user_version,6);assert.equal(saved.prepare('SELECT due FROM reviews').get().due,prior.due)}finally{saved.close()}
}finally{await app.close();rmSync(dir,{recursive:true,force:true})}});

test('version 7 exam migration makes a safety copy and preserves completed attempts',async()=>{const dir=mkdtempSync(join(tmpdir(),'academy-v7-exam-'));const file=join(dir,'academy.db');let app=await open(file);try{const exam=(await req(app.base+'/api/exams')).data[0];const session=(await req(app.base+'/api/exam-sessions','POST',{examId:exam.id})).data;const submitted=await req(app.base+'/api/exam-sessions/'+session.id,'PUT',{version:1,answers:session.answers.map(()=>0),finish:true});assert.equal(submitted.status,200);app.db.exec('ALTER TABLE exam_sessions DROP COLUMN finished_reason; ALTER TABLE exam_sessions DROP COLUMN deadline; PRAGMA user_version=7');await app.close();app=await open(file);const result=(await req(app.base+'/api/exam-sessions/'+session.id)).data;assert.equal(result.finishedReason,'submitted');assert.equal(result.deadline,null);assert.equal(result.result.total,session.answers.length);const files=readdirSync(join(dir,'backups'));assert.equal(files.length,1);const saved=new DatabaseSync(join(dir,'backups',files[0]),{readOnly:true});try{assert.equal(saved.prepare('PRAGMA user_version').get().user_version,7);assert.ok(!saved.prepare('PRAGMA table_info(exam_sessions)').all().some(c=>c.name==='deadline'))}finally{saved.close()}}finally{await app.close();rmSync(dir,{recursive:true,force:true})}});

test('version 15 receives a safety snapshot before project dependency migration',async()=>{const dir=mkdtempSync(join(tmpdir(),'academy-v15-'));const file=join(dir,'academy.db');let app=await open(file);try{await putNote(app.base,'slices','before v16');app.db.exec('DROP TABLE go_project_modules; PRAGMA user_version=15');await app.close();app=await open(file);assert.equal(app.db.prepare('PRAGMA user_version').get().user_version,16);assert.equal(app.db.prepare('SELECT text FROM notes').get().text,'before v16');const files=readdirSync(join(dir,'backups'));assert.equal(files.length,1);const saved=new DatabaseSync(join(dir,'backups',files[0]),{readOnly:true});try{assert.equal(saved.prepare('PRAGMA user_version').get().user_version,15)}finally{saved.close()}}finally{await app.close();rmSync(dir,{recursive:true,force:true})}});
