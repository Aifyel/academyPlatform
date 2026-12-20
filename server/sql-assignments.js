import {readFileSync} from 'node:fs';
export const defaultSqlAssignments=JSON.parse(readFileSync(new URL('../content/sql-assignments.json',import.meta.url),'utf8'));
const text=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.length<=max&&v.isWellFormed();
export const validSqlQuery=q=>text(q,10000)&&/^\s*(?:SELECT|WITH)\b/i.test(q);
export function validateSqlAssignments(catalog){
 if(!catalog||catalog.version!==1||!Array.isArray(catalog.assignments)||catalog.assignments.length>1000)return ['Некорректный каталог SQL-заданий'];
 const ids=new Set(),errors=[];for(const task of catalog.assignments){if(!task||typeof task.id!=='string'||!/^[a-z0-9-]{1,80}$/.test(task.id)||ids.has(task.id)||!text(task.title,100)||!text(task.description,10000)||!text(task.starter,10000)||typeof task.ordered!=='boolean'||typeof task.checkColumns!=='boolean'||!Array.isArray(task.cases)||task.cases.length<1||task.cases.length>3||task.cases.some(c=>!c||!text(c.setup,20000)||!validSqlQuery(c.expected))){errors.push(`Некорректное SQL-задание: ${task?.id||'?'}`);continue}ids.add(task.id)}return errors;
}
export function publicSqlAssignments(catalog){return catalog.assignments.map(({id,title,description,starter,ordered,checkColumns})=>({id,title,description,starter,ordered,checkColumns}))}
