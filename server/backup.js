import { validateExamSession } from './exams.js';
import { validDiagnosticSnapshot } from './diagnostic.js';
import { validateDesign } from './designs.js';
import { validatePlan } from './daily-plans.js';
// Portable JSON snapshots. Imports replace all supported rows in one transaction.
const schema = {
  progress: ['lesson','completed','quiz_passed','updated'],
  drafts: ['exercise','code','version','updated'],
  notes: ['lesson','text','updated'],
  bookmarks: ['lesson'],
  reviews: ['lesson','due','interval_index'],
  settings: ['key','value'],
  exercise_attempts: ['id','exercise','code','mode','status','output','created'],
  design_solutions: ['id','title','diagram','version','updated'],
  daily_plans: ['date','minutes','items','version','updated'],
  diagnostic_attempts: ['id','module','snapshot','created'],
  exam_sessions: ['id','snapshot','answers','status','version','created','updated']
};
export function exportBackup(db) {
  const data={};
  for(const [table,columns] of Object.entries(schema)) data[table]=db.prepare(`SELECT ${columns.join(',')} FROM ${table}`).all();
  return {format:'go-backend-academy',version:6,exportedAt:new Date().toISOString(),data};
}
export function importBackup(db, backup, catalog, beforeImport = () => {}) {
  const fail=message=>{throw new Error(message)};
  if(!backup || backup.format!=='go-backend-academy' || ![1,2,3,4,5,6].includes(backup.version) || !backup.data || typeof backup.data!=='object' || Array.isArray(backup.data)) fail('Неподдерживаемый формат или версия копии');
  const lessonIds=new Set(catalog.lessons.map(l=>l.id));
  const exerciseIds=new Set(catalog.lessons.filter(l=>l.exercise).map(l=>l.exercise.id));
  exerciseIds.add('playground');
  const text=(v,max=100000)=>typeof v==='string' && v.length<=max;
  const timestamp=v=>text(v,40)&&Number.isFinite(Date.parse(v));
  const data={...backup.data};
  if(backup.version===1 && data.exercise_attempts===undefined) data.exercise_attempts=[];
  if(backup.version<3 && data.design_solutions===undefined) data.design_solutions=[];
  if(backup.version<4 && data.daily_plans===undefined) data.daily_plans=[];
  if(backup.version<5 && data.diagnostic_attempts===undefined) data.diagnostic_attempts=[];
  if(backup.version<6 && data.exam_sessions===undefined) data.exam_sessions=[];
  for(const [table,columns] of Object.entries(schema)) {
    const rows=data[table];
    if(!Array.isArray(rows) || rows.length>10000) fail(`Некорректная таблица ${table}`);
    const ids=new Set();
    for(const row of rows) {
      if(!row || typeof row!=='object' || Array.isArray(row) || columns.some(c=>!Object.hasOwn(row,c))) fail(`Некорректная запись ${table}`);
      const id=row[columns[0]];
      if((table==='exercise_attempts'?!Number.isSafeInteger(id)||id<1:typeof id!=='string')||ids.has(id)) fail(`Повторяющийся или неверный идентификатор в ${table}`);
      ids.add(id);
      if(['progress','notes','bookmarks','reviews'].includes(table) && !lessonIds.has(id)) fail(`Неизвестная глава ${id}; импорт отменён`);
      if(table==='drafts'&&!exerciseIds.has(id)) fail(`Неизвестное упражнение ${id}; импорт отменён`);
      if(table==='progress'&&(![0,1].includes(row.completed)||![0,1].includes(row.quiz_passed)||!timestamp(row.updated)))fail('Некорректный прогресс');
      if(table==='drafts'&&(!text(row.code)||!Number.isSafeInteger(row.version)||row.version<1||!timestamp(row.updated)))fail('Некорректный черновик');
      if(table==='notes'&&(!text(row.text)||!timestamp(row.updated)))fail('Некорректная заметка');
      if(table==='reviews'&&(!timestamp(row.due)||!Number.isInteger(row.interval_index)||row.interval_index<0||row.interval_index>6))fail('Некорректное повторение');
      if(table==='exam_sessions'&&!validateExamSession(row))fail('Некорректная экзаменационная сессия в копии');
      if(table==='diagnostic_attempts') {
        let snapshot;try{snapshot=JSON.parse(row.snapshot)}catch{fail('Некорректная самопроверка в копии')}
        if(!/^[a-zA-Z0-9_-]{1,64}$/.test(id)||typeof row.module!=='string'||! /^[\w-]{1,100}$/.test(row.module)||!text(row.snapshot,200000)||!validDiagnosticSnapshot(snapshot)||!timestamp(row.created))fail('Некорректная самопроверка в копии');
      }
      if(table==='daily_plans') {
        let items;try{items=JSON.parse(row.items)}catch{fail('Некорректный план в копии')}
        if(!text(row.items,200000)||validatePlan(row.date,row.minutes,items,catalog)||!Number.isSafeInteger(row.version)||row.version<1||!timestamp(row.updated))fail('Некорректный план в копии');
      }
      if(table==='design_solutions') {
        let diagram;try{diagram=JSON.parse(row.diagram)}catch{fail('Некорректная схема в копии')}
        if(!/^[a-zA-Z0-9_-]{1,64}$/.test(id)||!text(row.diagram,200000)||validateDesign(row.title,diagram)||!Number.isSafeInteger(row.version)||row.version<1||!timestamp(row.updated))fail('Некорректная схема в копии');
      }
      if(table==='exercise_attempts'&&(!exerciseIds.has(row.exercise)||!text(row.code)||!['open','full'].includes(row.mode)||!text(row.status,50)||!text(row.output)||!timestamp(row.created)))fail('Некорректная попытка');
      if(table==='settings'&&(!['theme','dailyMinutes'].includes(id)||!text(row.value,50)||(id==='theme'&&!['dark','light'].includes(row.value))))fail('Некорректная настройка');
    }
  }
  beforeImport();
  db.exec('BEGIN IMMEDIATE');
  try{
    for(const [table,columns] of Object.entries(schema)){
      db.exec(`DELETE FROM ${table}`);
      const insert=db.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(()=>'?').join(',')})`);
      for(const row of data[table])insert.run(...columns.map(c=>row[c]));
    }
    db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e}
}
