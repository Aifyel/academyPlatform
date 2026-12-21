import {DatabaseSync} from 'node:sqlite';
import {lstatSync,openSync,closeSync} from 'node:fs';
import {dirname,join} from 'node:path';

// Separate rollback-journal database: each API handler holds a shared read lock;
// an import needs an exclusive lock until its handler really finishes.
export function createBackupApiLock(dbPath){
 if(dbPath===':memory:')return {acquire:()=>()=>{}};
 const file=join(dirname(dbPath),'.academy-backup-api-lock.sqlite');
 try{const fd=openSync(file,'wx',0o600);closeSync(fd)}catch(e){if(e.code!=='EEXIST')throw e}
 const stat=lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink())throw Error('Недопустимый файл координации резервного копирования.');
 const setup=new DatabaseSync(file);
 try{
  setup.exec('PRAGMA busy_timeout=0');
  if(setup.prepare('PRAGMA journal_mode').get().journal_mode!=='delete')throw Error('Недопустимый режим журнала файла координации.');
  setup.exec('CREATE TABLE IF NOT EXISTS academy_backup_lock (id INTEGER PRIMARY KEY CHECK(id=1)); INSERT OR IGNORE INTO academy_backup_lock VALUES (1)');
 }finally{setup.close()}
 return {acquire(exclusive){
  let lock;
  try{
   // Reject replacement by a link or another inode rather than coordinate on a different file.
   const current=lstatSync(file);if(!current.isFile()||current.isSymbolicLink()||current.dev!==stat.dev||current.ino!==stat.ino)throw Error('Файл координации изменён.');
   lock=new DatabaseSync(file);lock.exec('PRAGMA busy_timeout=0');
   if(lock.prepare('PRAGMA journal_mode').get().journal_mode!=='delete')throw Error('Недопустимый режим журнала файла координации.');
   lock.exec(exclusive?'BEGIN EXCLUSIVE':'BEGIN');
   if(lock.prepare('SELECT id FROM academy_backup_lock WHERE id=1').get()?.id!==1)throw Error('Файл координации повреждён.');
   return ()=>{try{lock.exec('ROLLBACK')}finally{lock.close()}};
  }catch(e){try{lock?.close()}catch{}throw e}
 }};
}
