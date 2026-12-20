import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {migrate} from '../server/database.js';
test('initial migration and repeat startup preserve data',()=>{const db=new DatabaseSync(':memory:');try{migrate(db);db.prepare('INSERT INTO notes VALUES(?,?,?)').run('functions','важно','today');migrate(db);assert.equal(db.prepare('PRAGMA user_version').get().user_version,16);assert.equal(db.prepare('SELECT text FROM notes').get().text,'важно')}finally{db.close()}});
test('unversioned legacy tables are preserved',()=>{const db=new DatabaseSync(':memory:');try{db.exec("CREATE TABLE notes(lesson TEXT PRIMARY KEY,text TEXT NOT NULL,updated TEXT NOT NULL); INSERT INTO notes VALUES ('functions','old','yesterday');");migrate(db);assert.equal(db.prepare('SELECT text FROM notes').get().text,'old');assert.equal(db.prepare('PRAGMA user_version').get().user_version,16)}finally{db.close()}});
test('newer database is rejected without downgrading its version',()=>{const db=new DatabaseSync(':memory:');try{db.exec('PRAGMA user_version=17');assert.throws(()=>migrate(db),/новее/);assert.equal(db.prepare('PRAGMA user_version').get().user_version,17)}finally{db.close()}});
test('version 1 database migrates while preserving progress',()=>{const db=new DatabaseSync(':memory:');try{
 migrate(db);db.prepare("INSERT INTO progress VALUES('functions',1,1,'2026-01-01T00:00:00.000Z')").run();db.exec('DROP TABLE exercise_attempts; PRAGMA user_version=1');migrate(db);
 assert.equal(db.prepare('PRAGMA user_version').get().user_version,16);assert.equal(db.prepare('SELECT completed FROM progress').get().completed,1);assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name='exercise_attempts'").get());
}finally{db.close()}});
test('failed version 7 migration rolls back both the column and schema version',()=>{const db=new DatabaseSync(':memory:');try{
 db.exec("CREATE TABLE reviews(lesson TEXT PRIMARY KEY,due TEXT NOT NULL,interval_index INTEGER NOT NULL); PRAGMA user_version=6");
 const dbWithFailure={prepare:sql=>db.prepare(sql),exec:sql=>{if(sql.includes('CREATE TABLE IF NOT EXISTS review_events'))throw new Error('simulated DDL failure');return db.exec(sql)}};
 assert.throws(()=>migrate(dbWithFailure),/simulated DDL failure/);assert.equal(db.prepare('PRAGMA user_version').get().user_version,6);assert.equal(db.prepare('PRAGMA table_info(reviews)').all().some(c=>c.name==='revision'),false);
}finally{db.close()}});

test('version 7 migration rejects an incompatible object without changing the old schema',()=>{const db=new DatabaseSync(':memory:');try{
 db.exec("CREATE TABLE reviews(lesson TEXT PRIMARY KEY,due TEXT NOT NULL,interval_index INTEGER NOT NULL); CREATE VIEW review_events AS SELECT 1 AS id; PRAGMA user_version=6");
 assert.throws(()=>migrate(db),/Некорректная таблица/);assert.equal(db.prepare('PRAGMA user_version').get().user_version,6);assert.equal(db.prepare('PRAGMA table_info(reviews)').all().some(c=>c.name==='revision'),false);
}finally{db.close()}});

test('version 8 migration rolls back both new fields if the second change fails',()=>{const db=new DatabaseSync(':memory:');try{migrate(db);db.exec('ALTER TABLE exam_sessions DROP COLUMN finished_reason; ALTER TABLE exam_sessions DROP COLUMN deadline; PRAGMA user_version=7');const broken={prepare:sql=>db.prepare(sql),exec:sql=>{if(sql.includes('ALTER TABLE exam_sessions ADD COLUMN finished_reason'))throw new Error('simulated');return db.exec(sql)}};assert.throws(()=>migrate(broken),/simulated/);assert.equal(db.prepare('PRAGMA user_version').get().user_version,7);assert.ok(!db.prepare('PRAGMA table_info(exam_sessions)').all().some(c=>c.name==='deadline'));migrate(db);assert.equal(db.prepare('PRAGMA user_version').get().user_version,16)}finally{db.close()}});
