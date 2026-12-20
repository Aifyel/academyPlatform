import {validateProjectAttempt} from './project-attempts.js';
import {validateSqlAttempt} from './sql-attempts.js';
export const MAX_PRACTICE_COMPLETIONS=10000;
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
export function validatePracticeCompletion(row){return !!row&&['project','sql'].includes(row.kind)&&typeof row.assignment_id==='string'&&/^[a-z0-9-]{1,80}$/.test(row.assignment_id)&&row.id===`${row.kind}:${row.assignment_id}`&&typeof row.assignment_title==='string'&&!!row.assignment_title.trim()&&row.assignment_title.length<=(row.kind==='sql'?100:20000)&&row.assignment_title.isWellFormed()&&uuid(row.attempt_id)&&typeof row.completed==='string'&&row.completed.length<=40&&Number.isFinite(Date.parse(row.completed))}
export function completionForAttempt(kind,a){const row={id:`${kind}:${a.assignment_id}`,kind,assignment_id:a.assignment_id,assignment_title:a.assignment_title,attempt_id:a.id,completed:a.created};return a.status==='Accepted'&&validatePracticeCompletion(row)?row:null}
// Reconstruct only what is actually present in older history; never invent deleted attempts.
export function derivePracticeCompletions(projects,sql){
 const rows=[];for(const [kind,attempts,valid] of [['project',projects,validateProjectAttempt],['sql',sql,validateSqlAttempt]])if(Array.isArray(attempts))for(const a of attempts)if(a&&valid(a)){const row=completionForAttempt(kind,a);if(row)rows.push(row)}
 rows.sort((a,b)=>Date.parse(a.completed)-Date.parse(b.completed)||a.attempt_id.localeCompare(b.attempt_id));const unique=new Map();for(const row of rows)if(!unique.has(row.id))unique.set(row.id,row);return [...unique.values()];
}
