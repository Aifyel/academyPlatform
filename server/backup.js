import {randomUUID} from 'node:crypto';
import {validQuizAttempt,MAX_LESSON_QUIZ_ATTEMPTS,MAX_LESSON_QUIZ_BYTES} from './lesson-quiz-attempts.js';
import {lessonExercises} from '../shared/lesson-exercises.js';
import { MAX_BACKUP_BYTES,MAX_BACKUP_ROWS_PER_TABLE } from '../shared/backup-limits.js';
import { validateExamSession } from './exams.js';
import { validDiagnosticSnapshot } from './diagnostic.js';
import { validateDesign } from './designs.js';
import { validatePlan } from './daily-plans.js';
import { validateGoProject,MAX_GO_PROJECTS } from '../shared/go-projects.js';
import { validateProjectAttempt,MAX_PROJECT_ATTEMPTS } from '../shared/project-attempts.js';
import {validateModuleProxy,MAX_PROXY_HISTORY_BYTES,MAX_PROJECT_PROXY_BYTES} from '../shared/go-module-proxy.js';
import {validateSqlAttempt,MAX_SQL_ATTEMPTS} from '../shared/sql-attempts.js';
import {validatePracticeCompletion,derivePracticeCompletions,MAX_PRACTICE_COMPLETIONS} from '../shared/practice-completions.js';
import {validCaseDraft,validCaseAttempt,MAX_CASE_DRAFTS,MAX_CASE_ATTEMPTS} from './design-cases.js';
import {validFlashcard,validFlashcardEvent,MAX_FLASHCARDS,MAX_FLASHCARD_EVENTS} from '../shared/flashcards.js';
// Portable JSON snapshots. Imports replace all supported rows in one transaction.
const schema = {
  progress: ['lesson','completed','quiz_passed','updated'],
  lesson_quiz_passes: ['lesson','revision','passed_at'],
  lesson_quiz_attempts: ['id','lesson','snapshot','bytes','created'],
  drafts: ['exercise','code','version','updated'],
  notes: ['lesson','text','updated'],
  bookmarks: ['lesson'],
  reviews: ['lesson','due','interval_index','revision'],
  review_events: ['id','lesson','action','due_before','interval_before','due_after','interval_after','revision','created'],
  settings: ['key','value'],
  exercise_attempts: ['id','exercise','code','mode','status','output','created'],
  design_solutions: ['id','title','diagram','version','updated'],
  daily_plans: ['date','minutes','items','version','updated'],
  diagnostic_attempts: ['id','module','snapshot','created'],
  exam_sessions: ['id','snapshot','answers','status','version','created','updated','deadline','finished_reason'],
  go_projects: ['id','title','files','version','created','updated'],
  go_project_modules: ['project_id','proxy'],
  project_attempts: ['id','project_id','project_title','assignment_id','assignment_title','files','status','message','output','created'],
  project_attempt_modules: ['attempt_id','proxy'],
  sql_attempts: ['id','assignment_id','assignment_title','query','status','message','created'],
  sql_assignment_drafts: ['assignment_id','query','version','updated'],
  practice_completions: ['id','kind','assignment_id','assignment_title','attempt_id','completed'],
  design_case_drafts: ['case_id','case_snapshot','content','version','updated'],
  design_case_attempts: ['id','case_id','case_snapshot','content','design_title','diagram','draft_version','created'],
  flashcards: ['id','front','back','lesson','due','interval_index','version','created','updated'],
  flashcard_events: ['id','card_id','front','action','due_before','due_after','interval_before','interval_after','card_version','created']
};
export function exportBackup(db) {
  const data={};
  db.exec('BEGIN');
  try{
    for(const [table,columns] of Object.entries(schema)) data[table]=db.prepare(`SELECT ${columns.join(',')} FROM ${table}`).all();
    db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e}
  return {format:'go-backend-academy',version:18,exportedAt:new Date().toISOString(),data};
}
export function serializeBackup(db,catalog,maxBytes=MAX_BACKUP_BYTES){
  const backup=exportBackup(db);
  validateBackup(backup,catalog);
  const raw=JSON.stringify(backup);
  if(Buffer.byteLength(raw,'utf8')>maxBytes)throw new Error('JSON-копия превышает допустимый размер.');
  return raw;
}
export function validateBackup(backup,catalog) {
  const fail=message=>{throw new Error(message)};
  if(!backup || backup.format!=='go-backend-academy' || ![1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18].includes(backup.version) || !backup.data || typeof backup.data!=='object' || Array.isArray(backup.data)) fail('Неподдерживаемый формат или версия копии');
  const lessonIds=new Set(catalog.lessons.map(l=>l.id));
  const exerciseIds=new Set(catalog.lessons.flatMap(lessonExercises).map(e=>e.id));
  exerciseIds.add('playground');
  const text=(v,max=100000)=>typeof v==='string' && v.length<=max;
  const timestamp=v=>text(v,40)&&Number.isFinite(Date.parse(v));
  const data={...backup.data};
  if(backup.version===1 && data.exercise_attempts===undefined) data.exercise_attempts=[];
  if(backup.version<3 && data.design_solutions===undefined) data.design_solutions=[];
  if(backup.version<4 && data.daily_plans===undefined) data.daily_plans=[];
  if(backup.version<5 && data.diagnostic_attempts===undefined) data.diagnostic_attempts=[];
  if(backup.version<6 && data.exam_sessions===undefined) data.exam_sessions=[];
  if(backup.version<7){if(Array.isArray(data.reviews))data.reviews=data.reviews.map(row=>row&&typeof row==='object'?{...row,revision:0}:row);data.review_events=[];}
  if(backup.version<8&&Array.isArray(data.exam_sessions))data.exam_sessions=data.exam_sessions.map(row=>row&&typeof row==='object'?{...row,deadline:null,finished_reason:row.status==='completed'?'submitted':null}:row);
  if(backup.version<9&&data.go_projects===undefined)data.go_projects=[];
  if(backup.version<10&&data.project_attempts===undefined)data.project_attempts=[];
  if(backup.version<11){if(data.sql_attempts===undefined)data.sql_attempts=[];if(data.sql_assignment_drafts===undefined)data.sql_assignment_drafts=[];}
  if(backup.version<12)data.practice_completions=derivePracticeCompletions(data.project_attempts,data.sql_attempts);
  if(backup.version<13){if(data.design_case_drafts===undefined)data.design_case_drafts=[];if(data.design_case_attempts===undefined)data.design_case_attempts=[];}
  if(backup.version<14){if(data.flashcards===undefined)data.flashcards=[];if(data.flashcard_events===undefined)data.flashcard_events=[];}
  if(backup.version<15)data.project_attempt_modules=[];
  if(backup.version<16)data.go_project_modules=[];
  if(backup.version<17)data.lesson_quiz_passes=[];
  if(backup.version<18)data.lesson_quiz_attempts=[];
  for(const [table,columns] of Object.entries(schema)) {
    const rows=data[table];
    if(!Array.isArray(rows) || rows.length>MAX_BACKUP_ROWS_PER_TABLE) fail(`Некорректная таблица ${table}`);
    const ids=new Set();
    for(const row of rows) {
      if(!row || typeof row!=='object' || Array.isArray(row) || columns.some(c=>!Object.hasOwn(row,c))) fail(`Некорректная запись ${table}`);
      const id=row[columns[0]];
      if((['exercise_attempts','review_events'].includes(table)?!Number.isSafeInteger(id)||id<1:typeof id!=='string')||ids.has(id)) fail(`Повторяющийся или неверный идентификатор в ${table}`);
      ids.add(id);
      if(['progress','notes','bookmarks','reviews','lesson_quiz_passes'].includes(table) && !lessonIds.has(id)) fail(`Неизвестная глава ${id}; импорт отменён`);
      if(table==='drafts'&&!exerciseIds.has(id)) fail(`Неизвестное упражнение ${id}; импорт отменён`);
      if(table==='lesson_quiz_attempts'&&(!validQuizAttempt(row)||!lessonIds.has(row.lesson)))fail('Некорректная история мини-теста');
      if(table==='lesson_quiz_passes'&&(!Number.isSafeInteger(row.revision)||row.revision<1||!timestamp(row.passed_at)))fail('Некорректная отметка версии мини-теста');
      if(table==='progress'&&(![0,1].includes(row.completed)||![0,1].includes(row.quiz_passed)||!timestamp(row.updated)))fail('Некорректный прогресс');
      if(table==='drafts'&&(!text(row.code)||!Number.isSafeInteger(row.version)||row.version<1||!timestamp(row.updated)))fail('Некорректный черновик');
      if(table==='notes'&&(!text(row.text)||!timestamp(row.updated)))fail('Некорректная заметка');
      if(table==='reviews'&&(!timestamp(row.due)||!Number.isInteger(row.interval_index)||row.interval_index<0||row.interval_index>6||!Number.isSafeInteger(row.revision)||row.revision<0))fail('Некорректное повторение');
      if(table==='review_events'&&(!lessonIds.has(row.lesson)||!['remembered','forgot','postpone1','postpone7','reset'].includes(row.action)||!timestamp(row.due_before)||!timestamp(row.due_after)||!timestamp(row.created)||!Number.isInteger(row.interval_before)||row.interval_before<0||row.interval_before>6||!Number.isInteger(row.interval_after)||row.interval_after<0||row.interval_after>6||!Number.isSafeInteger(row.revision)||row.revision<1))fail('Некорректная история повторений');
      if(table==='sql_assignment_drafts'&&(!/^[a-z0-9-]{1,80}$/.test(id)||typeof row.query!=='string'||row.query.length>10000||!row.query.isWellFormed()||!Number.isSafeInteger(row.version)||row.version<1||!timestamp(row.updated)))fail('Некорректный SQL-черновик в копии');
      if(table==='flashcards'&&!validFlashcard(row))fail('Некорректная карточка в копии');
      if(table==='flashcard_events'&&!validFlashcardEvent(row))fail('Некорректная история карточек в копии');
      if(table==='design_case_drafts'&&!validCaseDraft(row))fail('Некорректный черновик System Design в копии');
      if(table==='design_case_attempts'&&!validCaseAttempt(row))fail('Некорректная попытка System Design в копии');
      if(table==='practice_completions'&&!validatePracticeCompletion(row))fail('Некорректный практический прогресс в копии');
      if(table==='sql_attempts'&&!validateSqlAttempt(row))fail('Некорректная SQL-попытка в копии');
      if(table==='project_attempt_modules'||table==='go_project_modules'){let proxy;if(typeof row.proxy!=='string'||row.proxy.length>MAX_PROXY_HISTORY_BYTES)fail('Некорректный набор модулей в копии');try{proxy=JSON.parse(row.proxy)}catch{fail('Некорректный набор модулей в копии')}if(validateModuleProxy(proxy))fail('Некорректный набор модулей в копии')}
      if(table==='project_attempts'&&!validateProjectAttempt(row))fail('Некорректная попытка проекта в копии');
      if(table==='exam_sessions'&&!validateExamSession(row))fail('Некорректная экзаменационная сессия в копии');
      if(table==='go_projects'){let files;try{files=JSON.parse(row.files)}catch{fail('Некорректный проект Go в копии')}if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)||typeof row.files!=='string'||row.files.length>650000||validateGoProject(row.title,files)||!Number.isSafeInteger(row.version)||row.version<1||!timestamp(row.created)||!timestamp(row.updated))fail('Некорректный проект Go в копии');}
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
  if(data.lesson_quiz_attempts.length>MAX_LESSON_QUIZ_ATTEMPTS||data.lesson_quiz_attempts.reduce((sum,row)=>sum+row.bytes,0)>MAX_LESSON_QUIZ_BYTES)fail('История мини-тестов превышает лимит');
  const passedLessons=new Set(data.progress.filter(row=>row.quiz_passed===1).map(row=>row.lesson));
  if(data.lesson_quiz_passes.some(row=>!passedLessons.has(row.lesson)))fail('Несогласованная отметка мини-теста');
  if(data.flashcards.length>MAX_FLASHCARDS||data.flashcard_events.length>MAX_FLASHCARD_EVENTS)fail('Слишком много карточек или записей истории в копии');
  if(data.design_case_drafts.length>MAX_CASE_DRAFTS||data.design_case_attempts.length>MAX_CASE_ATTEMPTS)fail('Слишком много кейсов System Design в копии');
  if(data.practice_completions.length>MAX_PRACTICE_COMPLETIONS)fail('Слишком много отметок практики в копии');
  if(data.sql_assignment_drafts.length>1000)fail('Слишком много SQL-черновиков в копии');
  if(data.sql_attempts.length>MAX_SQL_ATTEMPTS)fail('Слишком много SQL-попыток в копии');
  if(data.project_attempts.length>MAX_PROJECT_ATTEMPTS)fail('Слишком много попыток проектов в копии');
  const attempts=new Set(data.project_attempts.map(row=>row.id));let proxyBytes=0;for(const row of data.project_attempt_modules){proxyBytes+=Buffer.byteLength(row.proxy,'utf8');if(!attempts.has(row.attempt_id)||proxyBytes>MAX_PROXY_HISTORY_BYTES)fail('Несогласованные или слишком большие зависимости попыток в копии')}
  const projects=new Set(data.go_projects.map(row=>row.id));let projectProxyBytes=0;for(const row of data.go_project_modules){projectProxyBytes+=Buffer.byteLength(row.proxy,'utf8');if(!projects.has(row.project_id)||projectProxyBytes>MAX_PROJECT_PROXY_BYTES)fail('Несогласованные или слишком большие зависимости проектов в копии')}
  if(data.go_projects.length>MAX_GO_PROJECTS)fail('Слишком много проектов Go в копии');
  const reviewVersions=new Map(data.reviews.map(row=>[row.lesson,row.revision]));
  const eventRevisions=new Set();
  for(const row of data.review_events){const key=row.lesson+':'+row.revision;if(!reviewVersions.has(row.lesson)||row.revision>reviewVersions.get(row.lesson)||eventRevisions.has(key))fail('Несогласованная история повторений');eventRevisions.add(key)}
  return data;
}
export function importBackup(db, backup, catalog, beforeImport = () => {}) {
  const data=validateBackup(backup,catalog);
  db.exec('BEGIN IMMEDIATE');
  try{
    // Hold the writer reservation while taking the safety snapshot and replacing rows.
    beforeImport();
    for(const [table,columns] of Object.entries(schema)){
      db.exec(`DELETE FROM ${table}`);
      const insert=db.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(()=>'?').join(',')})`);
      for(const row of data[table])insert.run(...columns.map(c=>row[c]));
    }
    const changed=db.prepare('UPDATE academy_generation SET value=? WHERE id=1').run(randomUUID());
    if(changed.changes!==1)throw Error('Не удалось обновить поколение данных');
    db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e}
}
