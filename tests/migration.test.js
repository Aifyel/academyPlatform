import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {migrate} from '../server/database.js';
test('initial migration and repeat startup preserve data',()=>{const db=new DatabaseSync(':memory:');try{migrate(db);db.prepare('INSERT INTO notes VALUES(?,?,?)').run('functions','важно','today');migrate(db);assert.equal(db.prepare('PRAGMA user_version').get().user_version,5);assert.equal(db.prepare('SELECT text FROM notes').get().text,'важно')}finally{db.close()}});
test('unversioned legacy tables are preserved',()=>{const db=new DatabaseSync(':memory:');try{db.exec("CREATE TABLE notes(lesson TEXT PRIMARY KEY,text TEXT NOT NULL,updated TEXT NOT NULL); INSERT INTO notes VALUES ('functions','old','yesterday');");migrate(db);assert.equal(db.prepare('SELECT text FROM notes').get().text,'old');assert.equal(db.prepare('PRAGMA user_version').get().user_version,5)}finally{db.close()}});
test('newer database is rejected without downgrading its version',()=>{const db=new DatabaseSync(':memory:');try{db.exec('PRAGMA user_version=6');assert.throws(()=>migrate(db),/новее/);assert.equal(db.prepare('PRAGMA user_version').get().user_version,6)}finally{db.close()}});
test('version 1 database migrates while preserving progress',()=>{const db=new DatabaseSync(':memory:');try{
 migrate(db);db.prepare("INSERT INTO progress VALUES('functions',1,1,'2026-01-01T00:00:00.000Z')").run();db.exec('DROP TABLE exercise_attempts; PRAGMA user_version=1');migrate(db);
 assert.equal(db.prepare('PRAGMA user_version').get().user_version,5);assert.equal(db.prepare('SELECT completed FROM progress').get().completed,1);assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name='exercise_attempts'").get());
}finally{db.close()}});
