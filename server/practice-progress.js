import {completionForAttempt,MAX_PRACTICE_COMPLETIONS} from '../shared/practice-completions.js';
import {validateModuleProxy,MAX_PROXY_HISTORY_BYTES} from '../shared/go-module-proxy.js';
import {MAX_SQL_ATTEMPTS} from '../shared/sql-attempts.js';
import {MAX_PROJECT_ATTEMPTS} from '../shared/project-attempts.js';
// Synchronous SQLite transaction: the accepted attempt and its completion are
// committed together, or neither is. No runner result alone constitutes progress.
export function savePracticeAttempt(db,kind,a,{moduleProxy}={}){
 const sql=kind==='sql'?'INSERT INTO sql_attempts (id,assignment_id,assignment_title,query,status,message,created) SELECT ?,?,?,?,?,?,? WHERE (SELECT count(*) FROM sql_attempts)<?':'INSERT INTO project_attempts (id,project_id,project_title,assignment_id,assignment_title,files,status,message,output,created) SELECT ?,?,?,?,?,?,?,?,?,? WHERE (SELECT count(*) FROM project_attempts)<?';
 const values=kind==='sql'?[a.id,a.assignment_id,a.assignment_title,a.query,a.status,a.message,a.created,MAX_SQL_ATTEMPTS]:[a.id,a.project_id,a.project_title,a.assignment_id,a.assignment_title,a.files,a.status,a.message,a.output,a.created,MAX_PROJECT_ATTEMPTS];
 let inTransaction=false;
 try{db.exec('BEGIN IMMEDIATE');inTransaction=true;
  const saved=db.prepare(sql).run(...values);if(!saved.changes){db.exec('ROLLBACK');return {historySaved:false,progressSaved:false}}
  if(moduleProxy!==undefined){if(kind!=='project'||validateModuleProxy(moduleProxy))throw Error('Некорректные зависимости');const raw=JSON.stringify(moduleProxy),used=db.prepare('SELECT COALESCE(SUM(length(CAST(proxy AS BLOB))),0) AS total FROM project_attempt_modules').get().total;if(used+Buffer.byteLength(raw,'utf8')>MAX_PROXY_HISTORY_BYTES)throw Error('Достигнут предел зависимостей');db.prepare('INSERT INTO project_attempt_modules(attempt_id,proxy) VALUES (?,?)').run(a.id,raw)}
  let progressSaved=false;
  if(a.status==='Accepted'){
   const c=completionForAttempt(kind,a);if(!c)throw Error('Некорректная отметка');
   const insert=db.prepare('INSERT OR IGNORE INTO practice_completions(id,kind,assignment_id,assignment_title,attempt_id,completed) SELECT ?,?,?,?,?,? WHERE (SELECT count(*) FROM practice_completions)<?');
   insert.run(c.id,c.kind,c.assignment_id,c.assignment_title,c.attempt_id,c.completed,MAX_PRACTICE_COMPLETIONS);
   progressSaved=!!db.prepare('SELECT id FROM practice_completions WHERE id=?').get(c.id);if(!progressSaved)throw Error('Достигнут предел отметок');
  }
  db.exec('COMMIT');inTransaction=false;return {historySaved:true,progressSaved};
 }catch{if(inTransaction)try{db.exec('ROLLBACK')}catch{}return {historySaved:false,progressSaved:false}}
}
