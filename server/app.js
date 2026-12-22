import {validQuizAttemptId,quizAttemptView,sameQuizRequest,MAX_LESSON_QUIZ_ATTEMPTS,MAX_LESSON_QUIZ_BYTES,MAX_QUIZ_SNAPSHOT_BYTES} from './lesson-quiz-attempts.js';
import {lessonExercises,validateLessonExerciseIndex} from '../shared/lesson-exercises.js';
import {readLessonAsset} from './lesson-assets.js';
import {validateLessonQuiz,publicLessonQuiz,gradeLessonQuiz,quizSnapshotFits} from '../shared/lesson-quiz.js';
import {validLessonId} from '../shared/lesson-id.js';
import {readProjectSourceZip,MAX_SOURCE_ZIP_BYTES} from './project-source-zip.js';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { migrate } from './database.js';
import { serializeBackup, importBackup } from './backup.js';
import { createDockerRunner } from './runner.js';
import { createRunnerJournal } from './runner-journal.js';
import { createSafetyBackup } from './local-backup.js';
import { createBackupApiLock } from './backup-api-lock.js';
import { validDate,validatePlan } from './daily-plans.js';
import { validDiagnosticSnapshot } from './diagnostic.js';
import { validateExams,publicExam,gradeExam,examSessionView } from './exams.js';
import { validateDesign } from './designs.js';
import { runSQL } from './sql.js';
import { createPostgresLab } from './postgres-lab.js';
import { createDockerPostgres } from './docker-postgres.js';
import { createPersistentPostgres } from './persistent-postgres.js';
import {defaultFirstSetupPath,readFirstSetup,writeFirstSetup,resetFirstSetup} from './first-setup.js';
import { MAX_POSTGRES_ARCHIVE_BYTES } from './docker-postgres-transfer.js';
import { serveStatic, defaultStaticDir } from './static.js';
import { readBody } from './http-body.js';
import { MAX_BACKUP_BYTES,MAX_BACKUP_ROWS_PER_TABLE } from '../shared/backup-limits.js';
import { randomUUID } from 'node:crypto';
import { dirname,join } from 'node:path';
import { createPostgresSnapshots } from './postgres-snapshots.js';
import {validateGoProject,validProjectRunTarget,MAX_GO_PROJECTS} from '../shared/go-projects.js';
import {createGoDependencyDownloader} from './go-dependency-download.js';
import {moduleDownloadPlan} from '../shared/go-sum-plan.js';
import {setProjectModules,getProjectModules} from './project-modules.js';
import {validateModuleProxy,MAX_PROXY_HISTORY_BYTES} from '../shared/go-module-proxy.js';
import {validRunnerStdin,validRunnerArgs} from '../shared/runner-input.js';
import {defaultAssignments,validateProjectAssignments} from './project-assignments.js';
import {PROJECT_ATTEMPT_STATUSES,validateProjectAttempt} from '../shared/project-attempts.js';
import {defaultSqlAssignments,validateSqlAssignments,publicSqlAssignments,validSqlQuery} from './sql-assignments.js';
import {createDockerSqlAssignmentChecker} from './docker-sql-assignment-checker.js';
import {SQL_ATTEMPT_STATUSES,validateSqlAttempt} from '../shared/sql-attempts.js';
import {savePracticeAttempt} from './practice-progress.js';
import {validFlashcardFields,validFlashcard,validFlashcardId,scheduleFlashcard,MAX_FLASHCARDS,MAX_FLASHCARD_EVENTS} from '../shared/flashcards.js';
import {defaultDesignCases,validateDesignCases,emptyCaseContent,validCaseContent,validCaseDraft,validCaseAttempt,MAX_CASE_DRAFTS,MAX_CASE_ATTEMPTS} from './design-cases.js';

const defaultCatalog = JSON.parse(readFileSync(new URL('../content/catalog.json', import.meta.url), 'utf8'));
const examBank = JSON.parse(readFileSync(new URL('../content/exams.json',import.meta.url),'utf8'));
const examErrors=validateExams(examBank,defaultCatalog);if(examErrors.length)throw new Error('Некорректный банк экзаменов: '+examErrors.join('; '));
const projectAssignmentErrors=validateProjectAssignments(defaultAssignments);if(projectAssignmentErrors.length)throw new Error('Некорректные проектные задания: '+projectAssignmentErrors.join('; '));
const json = (res, code, data) => { res.writeHead(code, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}); res.end(JSON.stringify(data)); };
// Cancel only volatile runs when the HTTP client disconnects; graded attempts keep their existing semantics.
async function untilDisconnected(res,fn){const c=new AbortController(),close=()=>{if(!res.writableEnded)c.abort()};res.once('close',close);if(res.destroyed)c.abort();try{return await fn(c.signal)}finally{res.off('close',close)}}
export function createApp(dbPath = ':memory:', options = {}) {
  const catalog=options.catalog||defaultCatalog;const exerciseIndexErrors=validateLessonExerciseIndex(catalog);if(exerciseIndexErrors.length)throw Error('Некорректный каталог упражнений: '+exerciseIndexErrors.join('; '));for(const l of catalog.lessons){if(!validLessonId(l.id))throw Error(`Некорректный ID главы: ${l.id}`);if(l.quiz!==undefined){const error=validateLessonQuiz(l.quiz);if(error)throw Error(`Некорректный мини-тест главы ${l.id}: ${error}`);if(!quizSnapshotFits(l.quiz))throw Error(`Снимок мини-теста главы ${l.id} превышает 256 КиБ`)}}
  const designCases=options.designCases||defaultDesignCases;const caseErrors=validateDesignCases(designCases);if(caseErrors.length)throw new Error('Некорректные кейсы System Design: '+caseErrors.join('; '));
  const sqlAssignments=options.sqlAssignments||defaultSqlAssignments;const sqlErrors=validateSqlAssignments(sqlAssignments);if(sqlErrors.length)throw new Error('Некорректные SQL-задания: '+sqlErrors.join('; '));
  const pgJournal=()=>{if(dbPath===':memory:')return undefined;try{return createRunnerJournal(join(dirname(dbPath),'postgres-lab'),{kind:'postgres'})}catch{return {acquire:()=>false,read:()=>{throw Error('Журнал недоступен')},close:()=>{}}}};
  const sqlChecker=options.sqlAssignmentChecker||createDockerSqlAssignmentChecker({...options.sqlAssignmentCheckerOptions,lab:options.sqlAssignmentCheckerOptions?.lab||createDockerPostgres({...options.dockerPostgresOptions,journal:pgJournal()})});
  const projectAssignments=options.projectAssignments||defaultAssignments;const assignmentErrors=validateProjectAssignments(projectAssignments,options.projectAssignmentRoot);if(assignmentErrors.length)throw new Error('Некорректные проектные задания: '+assignmentErrors.join('; '));
  const goDependencies=options.goDependencies||createGoDependencyDownloader(options.goDependencyOptions);
  const postgresLab=options.postgresLab||createPostgresLab(options.postgresLabOptions);
  const dockerPostgres=options.dockerPostgres||createDockerPostgres({...options.dockerPostgresOptions,journal:pgJournal()});
  const snapshots=options.postgresSnapshots||createPostgresSnapshots(dbPath===':memory:'?null:join(dirname(dbPath),'postgres-snapshots'));
  const persistentPostgres=options.persistentPostgres||createPersistentPostgres({directory:dbPath===':memory:'?null:join(dirname(dbPath),'persistent-postgres'),...options.persistentPostgresOptions});
  const existed=dbPath!==':memory:' && existsSync(dbPath);
  const firstSetupPath=options.firstSetupPath??defaultFirstSetupPath(dbPath);
  // Automatic persistent PostgreSQL connection: when the first-setup file
  // says PostgreSQL is ready (or a database predates the setup file), resume
  // the container in the background instead of waiting for a manual click in
  // the lab. Creation is only automatic right after a completed setup.
  const persistentAutoConnect=async allowCreate=>{
    try{
      const st=await persistentPostgres.status();
      if(st.status!==200||!st.body?.ok)return;
      if(st.body.exists){const r=await persistentPostgres.resume({});if(r.status!==200)console.error('Автоматическое подключение постоянной PostgreSQL не удалось:',r.body?.error||r.status)}
      else if(allowCreate){const r=await persistentPostgres.start(true);if(r.status!==200)console.error('Автоматическое создание постоянной PostgreSQL не удалось:',r.body?.error||r.status)}
    }catch(error){console.error('Автоматическое подключение PostgreSQL не удалось:',error.message)}
  };
  try{
    const setupState=firstSetupPath?readFirstSetup(firstSetupPath):null;
    const setupReady=!!setupState?.completed&&(setupState.setup?setupState.setup.postgresReady===true&&!setupState.setup.skipped?.includes('postgres'):true);
    if(setupReady)void persistentAutoConnect(setupState.setup?.postgresReady===true);
  }catch{}
  const backupApiLock=createBackupApiLock(dbPath),releaseStartupLock=backupApiLock.acquire(true);
  let db;
  try {
    db=new DatabaseSync(dbPath);
    const version=db.prepare('PRAGMA user_version').get().user_version;
    if(existed && version>=0 && version<19) createSafetyBackup(db,dbPath,'migration');
    migrate(db);
  } catch (error) { db?.close(); throw error; }
  finally {releaseStartupLock()}
  let journal;if(!options.runner&&dbPath!==':memory:'){try{journal=createRunnerJournal(join(dirname(dbPath),'go-runner'))}catch{journal={acquire:()=>false,read:()=>{throw Error('Журнал недоступен')},close:()=>{}}}}
  const runner=options.runner||createDockerRunner({enabled:process.env.ACADEMY_DISABLE_DOCKER_RUNNER!=='1',catalog,projectAssignments,projectAssignmentRoot:options.projectAssignmentRoot,...options.runnerOptions,journal});
  const lesson = id => catalog.lessons.find(x => x.id === id);
  const hasExercise=id=>catalog.lessons.some(l=>lessonExercises(l).some(e=>e.id===id));
  const now = () => (options.clock?options.clock():new Date()).toISOString();
  const expireExams=stamp=>db.prepare("UPDATE exam_sessions SET status='completed',finished_reason='timeout',updated=?,version=CASE WHEN version<9007199254740991 THEN version+1 ELSE version END WHERE status='active' AND deadline IS NOT NULL AND deadline<=?").run(stamp,stamp);
  let shutdownQueued=false,zipImportBusy=false,backupImportBusy=false,activeApiRequests=0,draining=false;
  const drainWaiters=new Set();
  const beginDrain=()=>{draining=true};
  const waitForDrain=()=>!activeApiRequests&&!backupImportBusy?Promise.resolve():new Promise(resolve=>drainWaiters.add(resolve));
  const notifyDrain=()=>{if(!activeApiRequests&&!backupImportBusy){for(const resolve of drainWaiters)resolve();drainWaiters.clear()}};
  const server = options.server || createServer();
  server.on('request', async (req,res) => {
    let tracked=false,importOwner=false,releaseBackupLock;
    try {
      // This is a local-only service. Reject rebinding attempts using non-loopback Host names.
      const host=req.headers.host||'';
      if(!/^(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/i.test(host))return json(res,403,{error:'Допускаются только локальные адреса'});
      const url = new URL(req.url, 'http://localhost'); const path = url.pathname;
      // Import replaces the whole academy database. Do not overlap it with another
      // API handler in this process, including handlers that outlive a disconnected client.
      const isImport=req.method==='POST'&&path==='/api/backup/import';
      const coordinated=path.startsWith('/api/')&&path!=='/api/health'&&path!=='/api/application/shutdown';
      if(coordinated){
        if(draining){req.resume();return json(res,503,{error:'Приложение завершает работу. Дождитесь остановки.',...(isImport?{restoreNotStarted:true}:{})})}
        if(backupImportBusy||(isImport&&activeApiRequests)){req.resume();return json(res,409,{error:isImport?'Импорт не начат: дождитесь завершения других операций приложения и повторите попытку.':'Импорт резервной копии выполняется. Дождитесь его завершения.',...(isImport?{restoreNotStarted:true}:{})})}
        try{releaseBackupLock=backupApiLock.acquire(isImport)}catch(e){req.resume();const busy=/\blocked\b|\bbusy\b/i.test(String(e.message));return json(res,busy?409:503,{error:busy?'Другая операция приложения работает с данными. Дождитесь её завершения.':'Координация резервного копирования недоступна. Операция не начата.',...(isImport?{restoreNotStarted:true}:{})})}
        if(isImport){backupImportBusy=true;importOwner=true}else{activeApiRequests++;tracked=true}
      }
      if((req.method==='GET'||req.method==='HEAD')&&path.startsWith('/api/lesson-assets/')){
        const asset=path.slice('/api/lesson-assets/'.length);
        const allowed=catalog.lessons.some(l=>Array.isArray(l.content?.blocks)&&l.content.blocks.some(b=>b?.type==='image'&&b.asset===asset));
        if(!allowed)return json(res,404,{error:'Иллюстрация не найдена.'});
        try{const bytes=readLessonAsset(asset,options.lessonAssetsRoot);res.writeHead(200,{'Content-Type':'image/png','Content-Length':bytes.length,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"});return res.end(req.method==='HEAD'?undefined:bytes)}catch{return json(res,404,{error:'Иллюстрация недоступна.'})}
      }
      if(req.method==='GET' && path==='/api/health')return json(res,200,{name:'go-backend-academy',status:draining?'stopping':'ok',...(options.healthIdentity?{identity:options.healthIdentity}:{})});
      if(req.method==='GET' && path==='/api/backup/generation')return json(res,200,{generation:db.prepare('SELECT value FROM academy_generation WHERE id=1').get()?.value});
      if(req.method==='GET' && path==='/api/first-setup'){const state=readFirstSetup(firstSetupPath);if(!state.completed&&!state.invalid&&!state.reset&&!state.disabled&&existed)return json(res,200,{completed:true,setup:null,legacy:true});return json(res,200,state)}
      const generation=req.headers['x-academy-data-generation'];
      const mayChange=(!['GET','HEAD','OPTIONS'].includes(req.method)||path==='/api/exam-sessions'||path.startsWith('/api/exam-sessions/'))&&path.startsWith('/api/')&&path!=='/api/application/shutdown';
      if(mayChange&&generation!==undefined&&generation!==db.prepare('SELECT value FROM academy_generation WHERE id=1').get()?.value){res.setHeader('X-Academy-Stale-Data','1');req.resume();return json(res,409,{error:'Данные были восстановлены в другой вкладке или процессе. Сохраните несохранённые изменения в файлы и обновите страницу.',staleData:true,...(isImport?{restoreNotStarted:true}:{})})}
      if(req.method==='POST'&&path==='/api/go-projects/import-zip'){
        if(req.headers['x-academy-development-proxy']||!req.headers.origin||!/^127\.0\.0\.1:\d+$/.test(host)||req.headers.origin!==`http://${host}`)return json(res,403,{error:'Импорт ZIP доступен только через локальный адрес приложения.'});
        if(req.headers['content-type']!=='application/zip')return json(res,415,{error:'Ожидается ZIP архив.'});
        if(req.headers['x-academy-confirm']!=='yes')return json(res,400,{error:'Подтвердите импорт ZIP.'});
        if(zipImportBusy)return json(res,409,{error:'Другой импорт ZIP уже выполняется.'});zipImportBusy=true;
        try{const bytes=await readBody(req,MAX_SOURCE_ZIP_BYTES);if(bytes===null)return json(res,413,{error:'ZIP превышает ограничение 2 МиБ.'});try{const result=await readProjectSourceZip(bytes);if(!res.destroyed)return json(res,200,result)}catch(e){if(!res.destroyed)return json(res,400,{error:String(e.message||'Некорректный ZIP архив.').slice(0,1000)})}}finally{zipImportBusy=false}return;
      }
      if(req.method==='POST' && (path==='/api/docker-postgres/restore'||path==='/api/persistent-postgres/restore')){
        if(req.headers['x-academy-development-proxy'])return json(res,403,{error:'Лаборатория доступна только в локальной собранной версии.'});
        if(!req.headers.origin||!/^127\.0\.0\.1:\d+$/.test(host)||req.headers.origin!==`http://${host}`)return json(res,403,{error:'Лаборатория доступна только через локальный адрес приложения.'});
        if(req.headers['content-type']!=='application/octet-stream')return json(res,415,{error:'Ожидается двоичный архив PostgreSQL.'});
        if(req.headers['x-academy-confirm']!=='yes')return json(res,400,{error:'Подтвердите восстановление.'});
        const controller=new AbortController();const closed=()=>{if(!res.writableEnded)controller.abort()};res.once('close',closed);if(res.destroyed)controller.abort();
        try{const archive=await readBody(req,MAX_POSTGRES_ARCHIVE_BYTES);if(archive===null)return json(res,413,{error:'Архив превышает 16 МиБ.'});const target=path==='/api/persistent-postgres/restore'?persistentPostgres:dockerPostgres;const result=await target.restore(req.headers['x-academy-session'],archive,true,{signal:controller.signal});if(!res.destroyed)return json(res,result.status,result.body)}finally{res.off('close',closed)}
        return;
      }
      if (path.startsWith('/api/') && !['GET','HEAD'].includes(req.method)) {
        // Browser writes require JSON plus a same-origin request; the Vite proxy forwards its origin.
        const origin = req.headers.origin;
        if (origin) { try { if(new URL(origin).host !== host || new URL(origin).protocol !== 'http:') return json(res,403,{error:'Origin не разрешён'}); } catch { return json(res,403,{error:'Origin не разрешён'}); } }
        if (!req.headers['content-type']?.startsWith('application/json')) return json(res,415,{error:'Ожидается JSON'});
      }
      let body = {};
      if (!['GET','HEAD'].includes(req.method)) {
        const limit=path==='/api/playground/run'?1100000:path==='/api/backup/import'?(options.backupMaxBytes??MAX_BACKUP_BYTES):(path.startsWith('/api/go-projects')?13*1024*1024:(/^\/api\/(?:notes|drafts)\/[\w-]+$/.test(path)||/^\/api\/playground\/(?:draft|run)$/.test(path)||/^\/api\/exercises\/[\w-]+\/run$/.test(path))?650000:200000);
        const raw=await readBody(req,limit);
        if(raw===null)return json(res,413,{error:'Слишком большой запрос'});
        try { body = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw).replace(/^\uFEFF/,'') || '{}'); } catch { return json(res,400,{error:'Некорректный JSON'}); }
      }
      if(req.method==='GET'&&path==='/api/flashcards')return json(res,200,db.prepare('SELECT * FROM flashcards ORDER BY due,id').all());
      if(req.method==='POST'&&path==='/api/flashcards'){
        if(!validFlashcardFields(body?.front,body?.back,body?.lesson)||body.lesson!==null&&!lesson(body.lesson))return json(res,400,{error:'Заполните вопрос и ответ и выберите доступную главу.'});
        const id=randomUUID(),stamp=now();const saved=db.prepare('INSERT INTO flashcards(id,front,back,lesson,due,interval_index,version,created,updated) SELECT ?,?,?,?,?, -1,1,?,? WHERE (SELECT count(*) FROM flashcards)<?').run(id,body.front,body.back,body.lesson,stamp,stamp,stamp,MAX_FLASHCARDS);
        return saved.changes?json(res,201,db.prepare('SELECT * FROM flashcards WHERE id=?').get(id)):json(res,409,{error:'Достигнут предел карточек.'});
      }
      if(req.method==='GET'&&path==='/api/flashcard-events'){
        const before=url.searchParams.get('before'),beforeId=url.searchParams.get('beforeId');
        if((before===null)!==(beforeId===null)||(before!==null&&(before.length>40||!Number.isFinite(Date.parse(before))||!validFlashcardId(beforeId))))return json(res,400,{error:'Некорректный указатель истории.'});
        const rows=before===null?db.prepare('SELECT * FROM flashcard_events ORDER BY created DESC,id DESC LIMIT 100').all():db.prepare('SELECT * FROM flashcard_events WHERE created<? OR (created=? AND id<?) ORDER BY created DESC,id DESC LIMIT 100').all(before,before,beforeId);
        return json(res,200,rows);
      }
      const cardEventMatch=path.match(/^\/api\/flashcard-events\/([0-9a-f-]{36})$/);
      if(cardEventMatch&&req.method==='DELETE'){if(!validFlashcardId(cardEventMatch[1])||body?.confirmed!==true)return json(res,400,{error:'Подтвердите удаление записи истории.'});const removed=db.prepare('DELETE FROM flashcard_events WHERE id=?').run(cardEventMatch[1]);return removed.changes?json(res,200,{ok:true}):json(res,404,{error:'Запись не найдена.'})}
      const cardMatch=path.match(/^\/api\/flashcards\/([0-9a-f-]{36})(?:\/(review))?$/);
      if(cardMatch){const id=cardMatch[1];if(!validFlashcardId(id))return json(res,400,{error:'Некорректный идентификатор карточки.'});
        if(req.method==='GET'&&!cardMatch[2]){const row=db.prepare('SELECT * FROM flashcards WHERE id=?').get(id);return row?json(res,200,row):json(res,404,{error:'Карточка не найдена.'})}
        if(req.method==='PUT'&&!cardMatch[2]){
          if(!validFlashcardFields(body?.front,body?.back,body?.lesson)||body.lesson!==null&&!lesson(body.lesson)||!Number.isSafeInteger(body?.version)||body.version<1||body.version>=Number.MAX_SAFE_INTEGER)return json(res,400,{error:'Некорректные данные карточки.'});
          const updated=db.prepare('UPDATE flashcards SET front=?,back=?,lesson=?,version=version+1,updated=? WHERE id=? AND version=?').run(body.front,body.back,body.lesson,now(),id,body.version);
          return updated.changes?json(res,200,db.prepare('SELECT * FROM flashcards WHERE id=?').get(id)):json(res,409,{error:'Карточка изменена или удалена в другом окне. Скопируйте изменения перед обновлением.'});
        }
        if(req.method==='DELETE'&&!cardMatch[2]){if(body?.confirmed!==true||!Number.isSafeInteger(body.version)||body.version<1)return json(res,400,{error:'Подтвердите удаление карточки.'});const removed=db.prepare('DELETE FROM flashcards WHERE id=? AND version=?').run(id,body.version);return removed.changes?json(res,200,{ok:true}):json(res,409,{error:'Карточка изменена или удалена в другом окне.'})}
        if(req.method==='POST'&&cardMatch[2]==='review'){
          if(!Number.isSafeInteger(body?.version)||body.version<1||body.version>=Number.MAX_SAFE_INTEGER||!['remembered','forgot','postpone1','postpone7','reset'].includes(body.action))return json(res,400,{error:'Некорректное действие повторения.'});
          db.exec('BEGIN IMMEDIATE');let open=true;try{
            const row=db.prepare('SELECT * FROM flashcards WHERE id=?').get(id);if(!row||row.version!==body.version||!validFlashcard(row)){db.exec('ROLLBACK');open=false;return json(res,409,{error:'Карточка изменена или удалена. Обновите список перед повтором.'})}
            const stamp=now(),scheduled=scheduleFlashcard(row,body.action,Date.parse(stamp));if(!scheduled){db.exec('ROLLBACK');open=false;return json(res,409,{error:'Повторение ещё не наступило или дата недопустима.'})}
            if(db.prepare('SELECT count(*) n FROM flashcard_events').get().n>=MAX_FLASHCARD_EVENTS){db.exec('ROLLBACK');open=false;return json(res,409,{error:'История карточек заполнена. Удалите ненужные записи.'})}
            const version=row.version+1;db.prepare('UPDATE flashcards SET due=?,interval_index=?,version=?,updated=? WHERE id=?').run(scheduled.due,scheduled.interval_index,version,stamp,id);
            db.prepare('INSERT INTO flashcard_events(id,card_id,front,action,due_before,due_after,interval_before,interval_after,card_version,created) VALUES(?,?,?,?,?,?,?,?,?,?)').run(randomUUID(),id,row.front,body.action,row.due,scheduled.due,row.interval_index,scheduled.interval_index,version,stamp);
            db.exec('COMMIT');open=false;return json(res,200,db.prepare('SELECT * FROM flashcards WHERE id=?').get(id));
          }catch(e){if(open)db.exec('ROLLBACK');throw e}
        }
      }
      if(req.method==='GET'&&path==='/api/design-cases')return json(res,200,designCases.cases);
      if(req.method==='GET'&&path==='/api/design-case-drafts'){
        const rows=db.prepare('SELECT * FROM design_case_drafts ORDER BY updated DESC,case_id').all();
        if(rows.some(row=>!validCaseDraft(row)))return json(res,500,{error:'Некорректный черновик кейса в хранилище.'});
        return json(res,200,rows.map(row=>({caseId:row.case_id,case:JSON.parse(row.case_snapshot),version:row.version,updated:row.updated})));
      }
      if(req.method==='GET'&&path==='/api/design-case-attempts'){
        const rows=db.prepare('SELECT * FROM design_case_attempts ORDER BY created DESC,id DESC').all();if(rows.some(row=>!validCaseAttempt(row)))return json(res,500,{error:'Некорректная попытка кейса в хранилище.'});
        return json(res,200,rows.map(row=>({id:row.id,caseId:row.case_id,title:JSON.parse(row.case_snapshot).title,created:row.created})));
      }
      const caseAttemptMatch=path.match(/^\/api\/design-case-attempts\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/);
      if(caseAttemptMatch){const row=db.prepare('SELECT * FROM design_case_attempts WHERE id=?').get(caseAttemptMatch[1]);
        if(!row)return json(res,404,{error:'Попытка не найдена.'});
        if(req.method==='GET'){if(!validCaseAttempt(row))return json(res,500,{error:'Некорректная попытка в хранилище.'});return json(res,200,{id:row.id,case:JSON.parse(row.case_snapshot),content:JSON.parse(row.content),designTitle:row.design_title,diagram:JSON.parse(row.diagram),draftVersion:row.draft_version,created:row.created})}
        if(req.method==='DELETE'){if(body?.confirmed!==true)return json(res,400,{error:'Подтвердите удаление попытки.'});db.prepare('DELETE FROM design_case_attempts WHERE id=?').run(row.id);return json(res,200,{ok:true})}
      }
      const caseMatch=path.match(/^\/api\/design-cases\/([a-z0-9-]{1,80})\/(draft|submit)$/);
      if(caseMatch){const caseId=caseMatch[1],action=caseMatch[2];
        if(action==='draft'){
          const stored=db.prepare('SELECT * FROM design_case_drafts WHERE case_id=?').get(caseId),current=designCases.cases.find(c=>c.id===caseId);
          if(stored&&!validCaseDraft(stored))return json(res,500,{error:'Некорректный черновик в хранилище.'});
          const task=stored?JSON.parse(stored.case_snapshot):current;if(!task)return json(res,404,{error:'Кейс не найден.'});
          if(req.method==='GET')return json(res,200,{case:task,content:stored?JSON.parse(stored.content):emptyCaseContent(task),version:stored?.version||0,catalogChanged:!current||JSON.stringify(current)!==JSON.stringify(task)});
          if(req.method==='PUT'){
            if(!Number.isSafeInteger(body?.version)||body.version<0||body.version>=Number.MAX_SAFE_INTEGER||!validCaseContent(task,body.content))return json(res,400,{error:'Некорректный черновик кейса.'});
            const updated=now(),content=JSON.stringify(body.content);let result;
            if(body.version===0)result=db.prepare('INSERT OR IGNORE INTO design_case_drafts(case_id,case_snapshot,content,version,updated) SELECT ?,?,?,1,? WHERE (SELECT count(*) FROM design_case_drafts)<?').run(caseId,JSON.stringify(task),content,updated,MAX_CASE_DRAFTS);
            else result=db.prepare('UPDATE design_case_drafts SET content=?,version=version+1,updated=? WHERE case_id=? AND version=?').run(content,updated,caseId,body.version);
            if(!result.changes)return json(res,409,{error:'Черновик изменён в другой вкладке или достигнут предел. Скопируйте изменения перед обновлением.'});return json(res,200,{version:body.version+1});
          }
          if(req.method==='DELETE'){if(body?.confirmed!==true||!Number.isSafeInteger(body.version)||body.version<1)return json(res,400,{error:'Подтвердите удаление черновика.'});const result=db.prepare('DELETE FROM design_case_drafts WHERE case_id=? AND version=?').run(caseId,body.version);return result.changes?json(res,200,{ok:true}):json(res,409,{error:'Черновик изменён или удалён в другой вкладке.'})}
        }
        if(action==='submit'&&req.method==='POST'){
          if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(body?.requestId||'')||!Number.isSafeInteger(body?.version)||body.version<1||body.confirmed!==true)return json(res,400,{error:'Сохраните черновик и подтвердите создание снимка.'});
          db.exec('BEGIN IMMEDIATE');let open=true;
          try{
            const previous=db.prepare('SELECT * FROM design_case_attempts WHERE id=?').get(body.requestId);
            if(previous){if(!validCaseAttempt(previous)||previous.case_id!==caseId||previous.draft_version!==body.version){db.exec('ROLLBACK');open=false;return json(res,409,{error:'Идентификатор отправки уже используется.'})}db.exec('COMMIT');open=false;return json(res,200,{id:previous.id,replayed:true})}
            const draft=db.prepare('SELECT * FROM design_case_drafts WHERE case_id=?').get(caseId);
            if(!draft||!validCaseDraft(draft)||draft.version!==body.version){db.exec('ROLLBACK');open=false;return json(res,409,{error:'Черновик изменён или удалён. Сохраните свою копию и обновите его.'})}
            const task=JSON.parse(draft.case_snapshot),content=JSON.parse(draft.content);
            if(!validCaseContent(task,content,true)){db.exec('ROLLBACK');open=false;return json(res,400,{error:'Выберите схему, заполните ответы и отметьте каждый критерий.'})}
            const design=db.prepare('SELECT * FROM design_solutions WHERE id=?').get(content.designId);
            if(!design||design.version!==content.designVersion){db.exec('ROLLBACK');open=false;return json(res,409,{error:'Схема удалена или изменена. Обновите список схем и заново выберите её версию.'})}
            const row={id:body.requestId,case_id:caseId,case_snapshot:draft.case_snapshot,content:draft.content,design_title:design.title,diagram:design.diagram,draft_version:draft.version,created:now()};
            if(!validCaseAttempt(row)){db.exec('ROLLBACK');open=false;return json(res,400,{error:'Данные схемы или кейса некорректны либо превышают лимит.'})}
            const saved=db.prepare('INSERT INTO design_case_attempts(id,case_id,case_snapshot,content,design_title,diagram,draft_version,created) SELECT ?,?,?,?,?,?,?,? WHERE (SELECT count(*) FROM design_case_attempts)<?').run(row.id,row.case_id,row.case_snapshot,row.content,row.design_title,row.diagram,row.draft_version,row.created,MAX_CASE_ATTEMPTS);
            if(!saved.changes){db.exec('ROLLBACK');open=false;return json(res,409,{error:'История кейсов заполнена. Удалите ненужные попытки.'})}
            db.exec('COMMIT');open=false;return json(res,201,{id:row.id,replayed:false});
          }catch(e){if(open)db.exec('ROLLBACK');throw e}
        }
      }
      if(req.method==='GET'&&path==='/api/sql-assignments')return json(res,200,publicSqlAssignments(sqlAssignments));
      if(req.method==='GET'&&path==='/api/sql-attempts')return json(res,200,db.prepare('SELECT id,assignment_id,assignment_title,status,created FROM sql_attempts ORDER BY created DESC,rowid DESC').all());
      const sqlAttemptMatch=path.match(/^\/api\/sql-attempts\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/);
      if(sqlAttemptMatch){if(req.method==='GET'){const row=db.prepare('SELECT * FROM sql_attempts WHERE id=?').get(sqlAttemptMatch[1]);return row?json(res,200,row):json(res,404,{error:'Попытка не найдена.'})}if(req.method==='DELETE'){if(body?.confirmed!==true)return json(res,400,{error:'Подтвердите удаление попытки.'});const deleted=db.prepare('DELETE FROM sql_attempts WHERE id=?').run(sqlAttemptMatch[1]);return deleted.changes?json(res,200,{ok:true}):json(res,404,{error:'Попытка не найдена.'})}}
      const sqlDraftMatch=path.match(/^\/api\/sql-assignments\/([a-z0-9-]{1,80})\/draft$/);
      if(sqlDraftMatch){const task=sqlAssignments.assignments.find(t=>t.id===sqlDraftMatch[1]);if(!task)return json(res,404,{error:'SQL-задание не найдено.'});
        if(req.method==='GET')return json(res,200,db.prepare('SELECT query,version FROM sql_assignment_drafts WHERE assignment_id=?').get(task.id)||{query:task.starter,version:0});
        if(req.method==='PUT'){if(typeof body?.query!=='string'||body.query.length>10000||!body.query.isWellFormed()||!Number.isSafeInteger(body.version)||body.version<0||body.version>=Number.MAX_SAFE_INTEGER)return json(res,400,{error:'Некорректный SQL-черновик.'});
          const updated=now(),version=body.version+1;let result;
          if(body.version===0)result=db.prepare('INSERT OR IGNORE INTO sql_assignment_drafts (assignment_id,query,version,updated) SELECT ?,?,?,? WHERE (SELECT count(*) FROM sql_assignment_drafts)<1000').run(task.id,body.query,version,updated);
          else result=db.prepare('UPDATE sql_assignment_drafts SET query=?,version=?,updated=? WHERE assignment_id=? AND version=?').run(body.query,version,updated,task.id,body.version);
          if(!result.changes)return json(res,409,{error:'Черновик изменён в другом окне или достигнут предел. Скопируйте изменения перед обновлением.'});return json(res,200,{version});
        }
      }
      const sqlAssignmentMatch=path.match(/^\/api\/sql-assignments\/([a-z0-9-]{1,80})\/check$/);
      if(req.method==='POST'&&sqlAssignmentMatch){
        if(req.headers['x-academy-development-proxy'])return json(res,403,{error:'SQL-проверка доступна только в локальной собранной версии.'});
        if(!req.headers.origin||!/^127\.0\.0\.1:\d+$/.test(host)||req.headers.origin!==`http://${host}`)return json(res,403,{error:'Проверка доступна только через локальный адрес приложения.'});
        const task=sqlAssignments.assignments.find(t=>t.id===sqlAssignmentMatch[1]);if(!task)return json(res,404,{error:'SQL-задание не найдено.'});
        if(body?.confirmed!==true||!validSqlQuery(body?.query))return json(res,400,{error:'Подтвердите проверку и введите SELECT или WITH длиной до 10 000 символов.'});
        const controller=new AbortController(),closed=()=>{if(!res.writableEnded)controller.abort()};res.once('close',closed);if(res.destroyed)controller.abort();
        try{const result=await sqlChecker.check(task,body.query,{signal:controller.signal});if(res.destroyed)return;let historySaved=false,progressSaved=false,historyWarning;
          if(SQL_ATTEMPT_STATUSES.includes(result.status)){const attempt={id:randomUUID(),assignment_id:task.id,assignment_title:task.title,query:body.query,status:result.status,message:String(result.message||'').slice(0,1000).toWellFormed(),created:now()};
            if(validateSqlAttempt(attempt))({historySaved,progressSaved}=savePracticeAttempt(db,'sql',attempt));
            if(!historySaved)historyWarning='Результат и возможная отметка прогресса не сохранены. Проверьте хранилище или удалите ненужные попытки.';
          }else historyWarning='Результат проверки не сохранён в историю.';
          return json(res,200,{...result,historySaved,progressSaved,...(historyWarning?{historyWarning}:{})});
        }finally{res.off('close',closed)}
      }
      if(req.method==='POST'&&path==='/api/go-dependencies/prepare'){
        if(req.headers['x-academy-development-proxy']||!req.headers.origin||!/^127\.0\.0\.1:\d+$/.test(host)||req.headers.origin!==`http://${host}`)return json(res,403,{error:'Загрузка доступна только через локальный адрес приложения.'});
        if(body?.confirmed!==true)return json(res,400,{error:'Подтвердите сетевую загрузку.'});
        try{moduleDownloadPlan(body?.goSum)}catch(e){return json(res,400,{error:e.message})}
        try{const data=await untilDisconnected(res,signal=>goDependencies.prepare(body.goSum,{signal}));if(!res.destroyed)return json(res,200,data)}catch(e){if(!res.destroyed)return json(res,503,{error:String(e.message||'Не удалось подготовить зависимости.').slice(0,1000)})}return;
      }
      if(req.method==='GET'&&path==='/api/project-attempts')return json(res,200,db.prepare('SELECT id,project_id,project_title,assignment_id,assignment_title,status,created,EXISTS(SELECT 1 FROM project_attempt_modules m WHERE m.attempt_id=project_attempts.id) AS has_module_proxy FROM project_attempts ORDER BY created DESC,rowid DESC').all());
      const projectAttempt=path.match(/^\/api\/project-attempts\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/);
      if(projectAttempt){
        if(req.method==='GET'){const row=db.prepare('SELECT * FROM project_attempts WHERE id=?').get(projectAttempt[1]);if(!row)return json(res,404,{error:'Попытка не найдена.'});const saved=db.prepare('SELECT proxy FROM project_attempt_modules WHERE attempt_id=?').get(row.id);let moduleProxy=null;if(saved){try{moduleProxy=JSON.parse(saved.proxy);if(validateModuleProxy(moduleProxy))throw Error('invalid')}catch{return json(res,500,{error:'Сохранённый набор зависимостей повреждён.'})}}return json(res,200,{...row,files:JSON.parse(row.files),moduleProxy})}
        if(req.method==='DELETE'){if(body?.confirmed!==true)return json(res,400,{error:'Подтвердите удаление попытки.'});let deleted;db.exec('BEGIN IMMEDIATE');try{deleted=db.prepare('DELETE FROM project_attempts WHERE id=?').run(projectAttempt[1]);db.prepare('DELETE FROM project_attempt_modules WHERE attempt_id=?').run(projectAttempt[1]);db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}return deleted.changes?json(res,200,{ok:true}):json(res,404,{error:'Попытка не найдена.'})}
      }
      if(req.method==='GET'&&path==='/api/project-assignments')return json(res,200,projectAssignments.assignments.map(({id,title,description})=>({id,title,description})));
      if(req.method==='GET'&&path==='/api/go-projects')return json(res,200,db.prepare('SELECT id,title,version,created,updated FROM go_projects ORDER BY updated DESC,id').all());
      if(req.method==='POST'&&path==='/api/go-projects'){
        const error=validateGoProject(body?.title,body?.files)||(body?.moduleProxy!=null&&validateModuleProxy(body.moduleProxy));if(error)return json(res,400,{error});const id=randomUUID(),stamp=now();
        let inserted;db.exec('BEGIN IMMEDIATE');try{inserted=db.prepare('INSERT INTO go_projects (id,title,files,version,created,updated) SELECT ?,?,?,1,?,? WHERE (SELECT count(*) FROM go_projects)<?').run(id,body.title.trim(),JSON.stringify(body.files),stamp,stamp,MAX_GO_PROJECTS);if(inserted.changes)setProjectModules(db,id,body.moduleProxy);db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');if(e.proxyQuota)return json(res,409,{error:e.message});throw e}
        if(!inserted.changes)return json(res,409,{error:'Достигнут предел проектов.'});return json(res,201,{id,title:body.title.trim(),files:body.files,version:1,created:stamp,updated:stamp,...(body.moduleProxy!==undefined?{moduleProxy:body.moduleProxy}:{})});
      }
      const projectMatch=path.match(/^\/api\/go-projects\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})(\/run)?$/);
      if(projectMatch){
        const row=db.prepare('SELECT * FROM go_projects WHERE id=?').get(projectMatch[1]);if(!row)return json(res,404,{error:'Проект не найден.'});
        if(!projectMatch[2]&&req.method==='GET'){let current,proxy;db.exec('BEGIN');try{current=db.prepare('SELECT * FROM go_projects WHERE id=?').get(projectMatch[1]);if(current)proxy=getProjectModules(db,current.id);db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}if(!current)return json(res,404,{error:'Проект не найден.'});return json(res,200,{...current,files:JSON.parse(current.files),moduleProxy:proxy})}
        if(!projectMatch[2]&&req.method==='PUT'){
          const error=validateGoProject(body?.title,body?.files)||(body?.moduleProxy!=null&&validateModuleProxy(body.moduleProxy));if(error)return json(res,400,{error});if(!Number.isSafeInteger(body?.version)||body.version<1||body.version>=Number.MAX_SAFE_INTEGER)return json(res,400,{error:'Некорректная версия проекта.'});
          const stamp=now();let update;db.exec('BEGIN IMMEDIATE');try{update=db.prepare('UPDATE go_projects SET title=?,files=?,version=version+1,updated=? WHERE id=? AND version=?').run(body.title.trim(),JSON.stringify(body.files),stamp,row.id,body.version);if(update.changes)setProjectModules(db,row.id,body.moduleProxy);db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');if(e.proxyQuota)return json(res,409,{error:e.message});throw e}
          if(!update.changes)return json(res,409,{error:'Проект изменён в другом окне. Сохраните локальные изменения перед обновлением.'});return json(res,200,{id:row.id,title:body.title.trim(),files:body.files,version:body.version+1,created:row.created,updated:stamp,...(body.moduleProxy!==undefined?{moduleProxy:body.moduleProxy}:{})});
        }
        if(!projectMatch[2]&&req.method==='DELETE'){
          if(body?.confirmed!==true||!Number.isSafeInteger(body?.version)||body.version<1)return json(res,400,{error:'Подтвердите удаление и укажите версию проекта.'});
          let deleted;db.exec('BEGIN IMMEDIATE');try{deleted=db.prepare('DELETE FROM go_projects WHERE id=? AND version=?').run(row.id,body.version);if(deleted.changes)setProjectModules(db,row.id,null);db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}if(!deleted.changes)return json(res,409,{error:'Проект изменён в другом окне.'});return json(res,200,{ok:true});
        }
        if(projectMatch[2]&&req.method==='POST'){
          if(req.headers['x-academy-development-proxy'])return json(res,403,{error:'Запуск через dev-прокси запрещён.'});
          if(!req.headers.origin||!/^127\.0\.0\.1:\d+$/.test(host)||req.headers.origin!==`http://${host}`)return json(res,403,{error:'Запуск доступен только через локальный адрес приложения.'});
          const error=validateGoProject(row.title,body?.files);if(error||(body?.stdin!==undefined&&(body.mode!=='run'||!validRunnerStdin(body.stdin)))||(body?.runTarget!==undefined&&(body.mode!=='run'||!validProjectRunTarget(body.runTarget,body.files)))||(body?.args!==undefined&&(body.mode!=='run'||!validRunnerArgs(body.args)))||(body?.moduleProxy!==undefined&&validateModuleProxy(body.moduleProxy))||!['run','build','test','assignment'].includes(body?.mode)||body?.confirmed!==true||(body.mode==='assignment'&&!projectAssignments.assignments.some(a=>a.id===body.assignment)))return json(res,400,{error:error||'Подтвердите запуск и выберите режим.'});
          if(body.mode==='assignment'&&body.moduleProxy!==undefined){const used=db.prepare('SELECT COALESCE(SUM(length(CAST(proxy AS BLOB))),0) AS total FROM project_attempt_modules').get().total;if(used+Buffer.byteLength(JSON.stringify(body.moduleProxy),'utf8')>MAX_PROXY_HISTORY_BYTES)return json(res,409,{error:'Недостаточно места для сохранения зависимостей в истории. Удалите ненужные попытки и повторите.'})}
          const params={files:body.files,mode:body.mode,...(body.mode==='assignment'?{assignment:body.assignment}:{}),...(body.stdin!==undefined?{stdin:body.stdin}:{}),...(body.runTarget!==undefined?{runTarget:body.runTarget}:{}),...(body.args!==undefined?{args:body.args}:{}),...(body.moduleProxy!==undefined?{moduleProxy:body.moduleProxy}:{})};
          const result=body.mode==='assignment'?await runner.runProject(params):await untilDisconnected(res,signal=>runner.runProject({...params,signal}));
          if(res.destroyed)return;
          if(body.mode!=='assignment')return json(res,200,result);
          let historySaved=false,progressSaved=false,historyWarning;
          if(PROJECT_ATTEMPT_STATUSES.includes(result?.status)){
            const task=projectAssignments.assignments.find(a=>a.id===body.assignment),attempt={id:randomUUID(),project_id:row.id,project_title:row.title,assignment_id:task.id,assignment_title:task.title,files:JSON.stringify(body.files),status:result.status,message:String(result.message||'').slice(0,1000).toWellFormed(),output:(String(result.output||'').length>20000?String(result.output).slice(0,19960)+'\n[Вывод обрезан в истории]':String(result.output||'')).toWellFormed(),created:now()};
            if(validateProjectAttempt(attempt)){
              ({historySaved,progressSaved}=savePracticeAttempt(db,'project',attempt,{moduleProxy:body.moduleProxy}));
            }
            if(!historySaved)historyWarning='Результат не сохранён в историю. Освободите место или проверьте хранилище; этот результат не подтверждает сохранённый прогресс.';
          }else historyWarning='Результат Runner не сохранён в историю.';
          return json(res,200,{...result,historySaved,progressSaved,...(historySaved?{}:{historyWarning})});
        }
      }
      if (req.method==='GET' && path==='/api/catalog') {
        return json(res,200,{...catalog,lessons:catalog.lessons.map(l=>({...l,question:{prompt:l.question.prompt,options:l.question.options},...(l.quiz!==undefined?{quiz:publicLessonQuiz(l.quiz)}:{}),...(l.exercises?{exercises:l.exercises.map(e=>({...e,solution:undefined}))}:{})}))});
      }
      if(req.method==='GET' && path==='/api/exam-sessions') {
        expireExams(now());
        const rows=db.prepare('SELECT * FROM exam_sessions ORDER BY updated DESC,rowid DESC LIMIT 100').all();
        return json(res,200,rows.map(row=>{const x=examSessionView(row);return {id:x.id,status:x.status,version:x.version,created:x.created,updated:x.updated,deadline:x.deadline,finishedReason:x.finishedReason,title:x.exam.title,examId:x.exam.id,correct:x.result?.correct,total:x.exam.questions.length}}));
      }
      if(req.method==='POST' && path==='/api/exam-sessions') {
        const exam=examBank.exams.find(e=>e.id===body?.examId);if(!exam)return json(res,404,{error:'Экзамен не найден'});
        const duration=body?.durationSeconds??null;if(duration!==null&&![600,1200,1800,3600].includes(duration))return json(res,400,{error:'Некорректное ограничение времени.'});
        const id=randomUUID(),created=now(),deadline=duration===null?null:new Date(Date.parse(created)+duration*1000).toISOString(),answers=Array(exam.questions.length).fill(null);
        const inserted=db.prepare("INSERT INTO exam_sessions (id,snapshot,answers,status,version,created,updated,deadline,finished_reason) SELECT ?,?,?,'active',1,?,?,?,NULL WHERE (SELECT count(*) FROM exam_sessions)<10000").run(id,JSON.stringify(exam),JSON.stringify(answers),created,created,deadline);
        if(!inserted.changes)return json(res,409,{error:'Достигнут предел истории. Удалите ненужные попытки.'});
        return json(res,201,examSessionView(db.prepare('SELECT * FROM exam_sessions WHERE id=?').get(id)));
      }
      const sessionMatch=path.match(/^\/api\/exam-sessions\/([a-zA-Z0-9_-]{1,64})$/);
      if(sessionMatch){
        expireExams(now());
        const row=db.prepare('SELECT * FROM exam_sessions WHERE id=?').get(sessionMatch[1]);if(!row)return json(res,404,{error:'Попытка не найдена'});
        if(req.method==='GET')return json(res,200,examSessionView(row));
        if(req.method==='PUT'||req.method==='DELETE'){
          if(!Number.isSafeInteger(body?.version)||body.version<1)return json(res,400,{error:'Некорректная версия попытки'});
          if(body.version!==row.version)return json(res,409,{error:row.finished_reason==='timeout'?'Время истекло. Несохранённые ответы не учтены; сохраните их в файл и обновите попытку.':'Попытка изменена в другом окне. Обновите её перед продолжением.'});
          if(req.method==='DELETE'){
            const deleted=db.prepare('DELETE FROM exam_sessions WHERE id=? AND version=?').run(row.id,row.version);
            return deleted.changes?json(res,200,{ok:true}):json(res,409,{error:'Попытка изменена в другом окне.'});
          }
          if(row.status!=='active')return json(res,409,{error:'Попытка уже завершена.'});
          if(body.version>=Number.MAX_SAFE_INTEGER)return json(res,400,{error:'Достигнут предел версии попытки.'});
          const exam=JSON.parse(row.snapshot),answers=body.answers;
          if(!Array.isArray(answers)||answers.length!==exam.questions.length||answers.some((a,i)=>a!==null&&(!Number.isInteger(a)||a<0||a>=exam.questions[i].options.length))||typeof body.finish!=='boolean')return json(res,400,{error:'Некорректные ответы'});
          if(body.finish&&answers.some(a=>a===null))return json(res,400,{error:'Перед завершением ответьте на все вопросы.'});
          const updated=now(),status=body.finish?'completed':'active';
          const change=db.prepare("UPDATE exam_sessions SET answers=?,status=?,finished_reason=?,version=version+1,updated=? WHERE id=? AND version=? AND status='active' AND (deadline IS NULL OR deadline>?)").run(JSON.stringify(answers),status,body.finish?'submitted':null,updated,row.id,row.version,updated);
          if(!change.changes){expireExams(now());return json(res,409,{error:'Попытка изменилась или время истекло. Несохранённые ответы не учтены; обновите попытку.'})}
          return json(res,200,examSessionView(db.prepare('SELECT * FROM exam_sessions WHERE id=?').get(row.id)));
        }
      }
      if(req.method==='GET' && path==='/api/exams')return json(res,200,examBank.exams.map(({id,revision,title,description,passPercent,questions})=>({id,revision,title,description,passPercent,questionCount:questions.length})));
      const examMatch=path.match(/^\/api\/exams\/([a-z0-9-]+)(\/submit)?$/);
      if(examMatch) {
        const exam=examBank.exams.find(e=>e.id===examMatch[1]);if(!exam)return json(res,404,{error:'Проверка не найдена'});
        if(req.method==='GET'&&!examMatch[2])return json(res,200,publicExam(exam));
        if(req.method==='POST'&&examMatch[2]){const graded=gradeExam(exam,body);return json(res,graded.status,graded.result||{error:graded.error});}
      }
      if(req.method==='GET' && path==='/api/diagnostic/attempts') {
        const rows=db.prepare('SELECT id,module,snapshot,created FROM diagnostic_attempts ORDER BY created DESC, rowid DESC LIMIT 100').all();
        return json(res,200,rows.map(row=>{const {requestAnswers,...snapshot}=JSON.parse(row.snapshot);return {...row,snapshot}}));
      }
      const diagnosticId=path.match(/^\/api\/diagnostic\/attempts\/([a-zA-Z0-9_-]{1,64})$/);
      if(req.method==='DELETE' && diagnosticId) {
        const result=db.prepare('DELETE FROM diagnostic_attempts WHERE id=?').run(diagnosticId[1]);
        return result.changes?json(res,200,{ok:true}):json(res,404,{error:'Попытка не найдена'});
      }
      if(req.method==='POST' && path==='/api/diagnostic') {
        const requestId=body?.requestId;
        if(requestId!==undefined&&(typeof requestId!=='string'||!/^diag-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(requestId)))return json(res,400,{error:'Некорректный идентификатор отправки'});
        if(typeof body?.module!=='string'||!Array.isArray(body.answers)||body.answers.length>100||body.answers.some(a=>!Number.isInteger(a)||a<0||a>1000))return json(res,400,{error:'Некорректные ответы'});
        const existing=requestId?db.prepare('SELECT * FROM diagnostic_attempts WHERE id=?').get(requestId):null;
        const resultFor=row=>{const {requestAnswers,...snapshot}=JSON.parse(row.snapshot);return {id:row.id,module:row.module,created:row.created,...snapshot,total:snapshot.results.length,correct:snapshot.results.filter(r=>r.correct).length}};
        const replay=row=>{const stored=JSON.parse(row.snapshot);if(row.module!==body.module||!Array.isArray(stored.requestAnswers)||JSON.stringify(stored.requestAnswers)!==JSON.stringify(body.answers))return json(res,409,{error:'Идентификатор отправки уже использован для других ответов.'});return json(res,200,resultFor(row))};
        if(existing)return replay(existing);
        const module=catalog.modules.find(m=>m.id===body.module);
        if(!module)return json(res,400,{error:'Выберите модуль'});
        const questions=module.lessons.map(id=>lesson(id));
        if(body.answers.length!==questions.length || body.answers.some((a,i)=>a>=questions[i].question.options.length))return json(res,400,{error:'Ответьте на каждый вопрос модуля'});
        const snapshot={moduleTitle:module.title,results:questions.map((l,i)=>({lesson:l.id,title:l.title,correct:body.answers[i]===l.question.answer,explanation:l.question.explanation})),...(requestId?{requestAnswers:body.answers}:{})};
        if(!validDiagnosticSnapshot(snapshot))return json(res,500,{error:'Вопросы модуля имеют неподдерживаемый формат'});
        const id=requestId||randomUUID(),created=now();
        // Atomic insertion and a replay check prevent duplicates even across server processes.
        const saved=db.prepare('INSERT OR IGNORE INTO diagnostic_attempts(id,module,snapshot,created) SELECT ?,?,?,? WHERE (SELECT count(*) FROM diagnostic_attempts)<10000').run(id,module.id,JSON.stringify(snapshot),created);
        if(!saved.changes){const row=requestId&&db.prepare('SELECT * FROM diagnostic_attempts WHERE id=?').get(id);if(row)return replay(row);return json(res,409,{error:'Достигнут предел истории самопроверок. Удалите ненужные попытки.'})}
        return json(res,200,resultFor({id,module:module.id,snapshot:JSON.stringify(snapshot),created}));
      }
      const completionMatch=path.match(/^\/api\/practice-completions\/(project|sql)\/([a-z0-9-]{1,80})$/);
      if(req.method==='DELETE'&&completionMatch){if(body?.confirmed!==true)return json(res,400,{error:'Подтвердите удаление отметки.'});const removed=db.prepare('DELETE FROM practice_completions WHERE id=?').run(`${completionMatch[1]}:${completionMatch[2]}`);return removed.changes?json(res,200,{ok:true}):json(res,404,{error:'Отметка не найдена.'})}
      if (req.method==='GET' && path==='/api/state') return json(res,200,{
        progress:db.prepare('SELECT progress.*,lesson_quiz_passes.revision AS quiz_revision FROM progress LEFT JOIN lesson_quiz_passes ON lesson_quiz_passes.lesson=progress.lesson').all().map(row=>{const quiz=lesson(row.lesson)?.quiz;return {...row,quiz_passed:quiz?Number(row.quiz_revision===quiz.revision&&row.quiz_passed===1):row.quiz_passed}}),drafts:db.prepare('SELECT * FROM drafts').all(),notes:db.prepare('SELECT * FROM notes').all(),bookmarks:db.prepare('SELECT * FROM bookmarks').all(),reviews:db.prepare('SELECT * FROM reviews').all(),settings:db.prepare('SELECT * FROM settings').all(),practiceCompletions:db.prepare('SELECT * FROM practice_completions ORDER BY completed DESC,id').all(),solved:db.prepare("SELECT DISTINCT exercise FROM exercise_attempts WHERE mode='full' AND status='Accepted'").all()
      });
      if(req.method==='GET' && path==='/api/backup') {
        try {
          const raw=serializeBackup(db,catalog,options.backupMaxBytes??MAX_BACKUP_BYTES);
          res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});return res.end(raw);
        } catch(error) {return json(res,422,{error:'Не удалось подготовить восстанавливаемую JSON-копию: '+error.message+' Закройте приложение и скопируйте всю папку данных.'})}
      }
      if(req.method==='POST' && path==='/api/backup/import') {
        try { importBackup(db,body,catalog,()=>createSafetyBackup(db,dbPath,'import',{separateConnection:true})); return json(res,200,{ok:true}); }
        catch(error) { return json(res,400,{error:`Не удалось импортировать копию: ${error.message}`}); }
      }
      if(req.method==='GET' && /^\/api\/daily-plans\//.test(path)) {
        const date=path.slice('/api/daily-plans/'.length);if(!validDate(date))return json(res,400,{error:'Некорректная дата плана'});
        const row=db.prepare('SELECT * FROM daily_plans WHERE date=?').get(date);
        return row?json(res,200,{...row,items:JSON.parse(row.items)}):json(res,200,{date,version:0,minutes:null,items:null});
      }
      if(req.method==='PUT' && /^\/api\/daily-plans\//.test(path)) {
        const date=path.slice('/api/daily-plans/'.length);const error=validatePlan(date,body.minutes,body.items,catalog);
        if(error||!Number.isSafeInteger(body.version)||body.version<0||body.version>=Number.MAX_SAFE_INTEGER)return json(res,400,{error:error||'Некорректная версия'});
        const version=body.version+1,updated=now();let result;
        const cleanItems=body.items.map(({id,kind,lesson,minutes,done})=>({id,kind,lesson,minutes,done}));
        db.exec('BEGIN IMMEDIATE');
        try {
          result=body.version===0?db.prepare('INSERT OR IGNORE INTO daily_plans VALUES(?,?,?,?,?)').run(date,body.minutes,JSON.stringify(cleanItems),version,updated):db.prepare('UPDATE daily_plans SET minutes=?,items=?,version=?,updated=? WHERE date=? AND version=?').run(body.minutes,JSON.stringify(cleanItems),version,updated,date,body.version);
          if(result.changes)db.prepare("INSERT INTO settings VALUES('dailyMinutes',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(body.minutes));
          db.exec('COMMIT');
        } catch(error) {db.exec('ROLLBACK');throw error}
        if(!result.changes)return json(res,409,{error:'План изменён в другом окне. Сохраните свои изменения перед обновлением.'});
        return json(res,200,{date,version,updated});
      }
      if(req.method==='GET' && path==='/api/designs') return json(res,200,db.prepare('SELECT id,title,version,updated FROM design_solutions ORDER BY updated DESC').all());
      if(req.method==='POST' && path==='/api/designs') {
        const error=validateDesign(body?.title,body?.diagram);if(error)return json(res,400,{error});
        const id=randomUUID(), updated=now();db.prepare('INSERT INTO design_solutions VALUES(?,?,?,?,?)').run(id,body.title,JSON.stringify(body.diagram),1,updated);
        return json(res,201,{id,version:1,updated});
      }
      let m;
      if((m=path.match(/^\/api\/designs\/([a-zA-Z0-9_-]+)$/))) {
        if(req.method==='GET') {const row=db.prepare('SELECT * FROM design_solutions WHERE id=?').get(m[1]);if(!row)return json(res,404,{error:'Схема не найдена'});return json(res,200,{...row,diagram:JSON.parse(row.diagram)});}
        if(req.method==='PUT') {
          const error=validateDesign(body?.title,body?.diagram);if(error||!Number.isSafeInteger(body?.version)||body.version<1||body.version>=Number.MAX_SAFE_INTEGER)return json(res,400,{error:error||'Некорректная версия'});
          const updated=now();const result=db.prepare('UPDATE design_solutions SET title=?,diagram=?,version=version+1,updated=? WHERE id=? AND version=?').run(body.title,JSON.stringify(body.diagram),updated,m[1],body.version);
          if(!result.changes) return json(res,409,{error:'Схема изменена или удалена в другом окне. Сохраните копию перед обновлением.'});
          return json(res,200,{id:m[1],version:body.version+1,updated});
        }
        if(req.method==='DELETE') {
          if(!Number.isSafeInteger(body?.version)||body.version<1)return json(res,400,{error:'Некорректная версия'});
          const result=db.prepare('DELETE FROM design_solutions WHERE id=? AND version=?').run(m[1],body.version);
          return result.changes?json(res,200,{ok:true}):json(res,409,{error:'Схема изменена или удалена в другом окне'});
        }
      }
      if((m=path.match(/^\/api\/lessons\/([\w-]+)\/quiz-attempts(?:\/([0-9a-f-]+))?$/))&&['GET','DELETE'].includes(req.method)){
        const l=lesson(m[1]);if(!l)return json(res,404,{error:'Урок не найден'});
        if(!m[2]&&req.method==='GET'){const rows=db.prepare('SELECT * FROM lesson_quiz_attempts WHERE lesson=? ORDER BY created DESC,rowid DESC LIMIT 50').all(l.id);return json(res,200,rows.map(row=>{const v=quizAttemptView(row);return {id:v.id,created:v.created,revision:v.result.revision,correct:v.result.correct,total:v.result.total,passed:v.result.passed}}))}
        if(!validQuizAttemptId(m[2]))return json(res,400,{error:'Некорректный идентификатор попытки.'});
        const row=db.prepare('SELECT * FROM lesson_quiz_attempts WHERE id=? AND lesson=?').get(m[2],l.id);if(!row)return json(res,404,{error:'Попытка не найдена.'});
        if(req.method==='GET')return json(res,200,quizAttemptView(row));
        if(body?.confirmed!==true)return json(res,400,{error:'Подтвердите удаление попытки.'});db.prepare('DELETE FROM lesson_quiz_attempts WHERE id=? AND lesson=?').run(m[2],l.id);return json(res,200,{ok:true});
      }
      if (req.method==='POST' && (m=path.match(/^\/api\/lessons\/([\w-]+)\/quiz$/))) {
        const l=lesson(m[1]); if (!l) return json(res,404,{error:'Урок не найден'});
        if(body?.requestId!==undefined&&!validQuizAttemptId(body.requestId))return json(res,400,{error:'Некорректный идентификатор запроса.'});
        const requestId=body?.requestId||randomUUID();
        if(l.quiz!==undefined||body?.requestId!==undefined){
          db.exec('BEGIN IMMEDIATE');try{
            const old=db.prepare('SELECT * FROM lesson_quiz_attempts WHERE id=?').get(requestId);
            if(old){if(old.lesson!==l.id||!sameQuizRequest(old,body)){db.exec('ROLLBACK');return json(res,409,{error:'Идентификатор запроса уже использован для другой попытки.'})}const result=quizAttemptView(old).result;db.exec('COMMIT');return json(res,200,{...result,attemptId:old.id,historySaved:true,replayed:true})}
            if(l.quiz===undefined){db.exec('ROLLBACK');return json(res,409,{error:'Этот мини-тест больше недоступен.'})}
            const graded=gradeLessonQuiz(l.quiz,body);if(graded.status!==200){db.exec('ROLLBACK');return json(res,graded.status,{error:graded.error})}
            const answers=body.answers.map(({id,answer})=>({id,answer})),snapshot=JSON.stringify({quiz:l.quiz,answers}),bytes=Buffer.byteLength(snapshot,'utf8');
            if(bytes>MAX_QUIZ_SNAPSHOT_BYTES){db.exec('ROLLBACK');return json(res,409,{error:'Снимок мини-теста превышает лимит.'})}
            const usage=db.prepare('SELECT count(*) AS count,coalesce(sum(bytes),0) AS bytes FROM lesson_quiz_attempts').get();
            if(usage.count>=MAX_LESSON_QUIZ_ATTEMPTS||usage.bytes+bytes>MAX_LESSON_QUIZ_BYTES){db.exec('ROLLBACK');return json(res,409,{error:'История мини-тестов заполнена. Удалите ненужные попытки перед проверкой.'})}
            const stamp=now();db.prepare('INSERT INTO lesson_quiz_attempts(id,lesson,snapshot,bytes,created) VALUES(?,?,?,?,?)').run(requestId,l.id,snapshot,bytes,stamp);
            if(graded.result.passed){db.prepare(`INSERT INTO progress(lesson,quiz_passed,updated) VALUES(?,1,?) ON CONFLICT(lesson) DO UPDATE SET quiz_passed=1,updated=excluded.updated`).run(l.id,stamp);db.prepare(`INSERT INTO lesson_quiz_passes(lesson,revision,passed_at) VALUES(?,?,?) ON CONFLICT(lesson) DO UPDATE SET revision=excluded.revision,passed_at=excluded.passed_at WHERE excluded.revision>=lesson_quiz_passes.revision`).run(l.id,l.quiz.revision,stamp)}
            db.exec('COMMIT');return json(res,200,{...graded.result,attemptId:requestId,historySaved:true,replayed:false});
          }catch(e){db.exec('ROLLBACK');throw e}
        }
        if (!Number.isInteger(body.answer) || body.answer<0 || body.answer>=l.question.options.length) return json(res,400,{error:'Выберите вариант'});
        const correct=body.answer===l.question.answer;
        if(correct) { db.prepare(`INSERT INTO progress(lesson,quiz_passed,updated) VALUES(?,1,?) ON CONFLICT(lesson) DO UPDATE SET quiz_passed=1,updated=excluded.updated`).run(l.id,now()); }
        return json(res,200,{correct,explanation:l.question.explanation});
      }
      if (req.method==='POST' && (m=path.match(/^\/api\/lessons\/([\w-]+)\/complete$/))) {
        const l=lesson(m[1]); if(!l)return json(res,404,{error:'Урок не найден'});
        db.exec('BEGIN IMMEDIATE');
        let due;
        try {
          db.prepare(`INSERT INTO progress(lesson,completed,updated) VALUES(?,1,?) ON CONFLICT(lesson) DO UPDATE SET completed=1,updated=excluded.updated`).run(l.id,now());
          db.prepare('INSERT OR IGNORE INTO reviews(lesson,due) VALUES(?,?)').run(l.id,new Date(Date.now()+86400000).toISOString());
          due=db.prepare('SELECT due FROM reviews WHERE lesson=?').get(l.id).due;
          db.exec('COMMIT');
        } catch(error) {db.exec('ROLLBACK');throw error}
        return json(res,200,{ok:true,due});
      }
      if((m=path.match(/^\/api\/drafts\/([\w-]+)$/))) {
        if(!hasExercise(m[1]))return json(res,404,{error:'Задание не найдено'});
        if(req.method==='GET')return json(res,200,db.prepare('SELECT code,version FROM drafts WHERE exercise=?').get(m[1])||{code:null,version:0});
        if(req.method==='PUT'){
          if(typeof body?.code!=='string'||Buffer.byteLength(body.code)>100000||!Number.isSafeInteger(body.version)||body.version<0||body.version>=Number.MAX_SAFE_INTEGER)return json(res,400,{error:'Некорректный черновик'});
          const version=body.version+1;
          const result=body.version===0
            ?db.prepare('INSERT OR IGNORE INTO drafts VALUES(?,?,?,?)').run(m[1],body.code,version,now())
            :db.prepare('UPDATE drafts SET code=?,version=?,updated=? WHERE exercise=? AND version=?').run(body.code,version,now(),m[1],body.version);
          if(!result.changes)return json(res,409,{error:'Черновик изменился. Скопируйте свой текст перед обновлением.'});
          return json(res,200,{version});
        }
      }
      if(req.method==='GET' && path==='/api/notes')return json(res,200,db.prepare("SELECT lesson,text,updated FROM notes WHERE text<>'' ORDER BY updated DESC,lesson").all());
      if((m=path.match(/^\/api\/notes\/([\w-]+)$/))) {
        if(!lesson(m[1]))return json(res,404,{error:'Урок не найден'});
        if(req.method==='GET')return json(res,200,db.prepare('SELECT lesson,text,updated FROM notes WHERE lesson=?').get(m[1])||{lesson:m[1],text:'',updated:null});
        if(req.method==='PUT'){
          if(typeof body?.text!=='string'||body.text.length>100000||!(body.expectedUpdated===null||(typeof body.expectedUpdated==='string'&&body.expectedUpdated.length<=40&&Number.isFinite(Date.parse(body.expectedUpdated)))))return json(res,400,{error:'Некорректная заметка или её версия'});
          const old=body.expectedUpdated===null?0:Date.parse(body.expectedUpdated);
          const time=Math.max(Date.now(),old+1);
          if(!Number.isFinite(time)||time>253402300799999)return json(res,400,{error:'Некорректная версия заметки'});
          const updated=new Date(time).toISOString();
          const result=body.expectedUpdated===null
            ?db.prepare('INSERT OR IGNORE INTO notes(lesson,text,updated) VALUES(?,?,?)').run(m[1],body.text,updated)
            :db.prepare('UPDATE notes SET text=?,updated=? WHERE lesson=? AND updated=?').run(body.text,updated,m[1],body.expectedUpdated);
          if(!result.changes)return json(res,409,{error:'Заметка изменилась в другом окне. Скопируйте свой текст перед обновлением.'});
          return json(res,200,{updated});
        }
      }
      if((m=path.match(/^\/api\/bookmarks\/([\w-]+)$/)) && ['POST','PUT'].includes(req.method)) {
        if(!lesson(m[1])) return json(res,404,{error:'Урок не найден'});
        if(req.method==='PUT') {
          if(typeof body?.bookmarked!=='boolean')return json(res,400,{error:'Укажите состояние закладки'});
          if(body.bookmarked)db.prepare('INSERT OR IGNORE INTO bookmarks VALUES(?)').run(m[1]);
          else db.prepare('DELETE FROM bookmarks WHERE lesson=?').run(m[1]);
          return json(res,200,{bookmarked:body.bookmarked});
        }
        // Legacy toggle must also be atomic across database connections.
        db.exec('BEGIN IMMEDIATE');let bookmarked;
        try{const found=db.prepare('SELECT 1 FROM bookmarks WHERE lesson=?').get(m[1]);bookmarked=!found;if(found)db.prepare('DELETE FROM bookmarks WHERE lesson=?').run(m[1]);else db.prepare('INSERT INTO bookmarks VALUES(?)').run(m[1]);db.exec('COMMIT')}catch(error){db.exec('ROLLBACK');throw error}
        return json(res,200,{bookmarked});
      }
      if(req.method==='GET' && path==='/api/review-events') {
        const lessons=url.searchParams.getAll('lesson'),cursors=url.searchParams.getAll('before');
        if(lessons.length>1||(lessons.length===1&&!lesson(lessons[0]))||cursors.length>1||(cursors.length===1&&(!/^[1-9]\d*$/.test(cursors[0])||!Number.isSafeInteger(Number(cursors[0])))))return json(res,400,{error:'Некорректный фильтр истории'});
        const clauses=[],values=[];if(lessons.length){clauses.push('lesson=?');values.push(lessons[0])}if(cursors.length){clauses.push('id<?');values.push(Number(cursors[0]))}
        return json(res,200,db.prepare('SELECT * FROM review_events'+(clauses.length?' WHERE '+clauses.join(' AND '):'')+' ORDER BY id DESC LIMIT 50').all(...values));
      }
      if(req.method==='DELETE' && (m=path.match(/^\/api\/review-events\/(\d+)$/))) {
        const id=Number(m[1]);if(!Number.isSafeInteger(id)||id<1)return json(res,400,{error:'Некорректный идентификатор'});
        const result=db.prepare('DELETE FROM review_events WHERE id=?').run(id);return result.changes?json(res,200,{ok:true}):json(res,404,{error:'Запись не найдена'});
      }
      if(req.method==='POST' && (m=path.match(/^\/api\/reviews\/([\w-]+)$/))) {
        const action=body?.action??(typeof body?.remembered==='boolean'?(body.remembered?'remembered':'forgot'):null);
        if(!['remembered','forgot','postpone1','postpone7','reset'].includes(action)||typeof body.expectedDue!=='string'||body.expectedDue.length>40||!Number.isInteger(body.expectedInterval)||body.expectedInterval<0||body.expectedInterval>6||!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0||body.expectedRevision>=Number.MAX_SAFE_INTEGER)return json(res,400,{error:'Некорректные данные повторения'});
        db.exec('BEGIN IMMEDIATE');
        try{
          const r=db.prepare('SELECT * FROM reviews WHERE lesson=?').get(m[1]);
          if(!r){db.exec('ROLLBACK');return json(res,404,{error:'Повторение не найдено'})}
          if(r.due!==body.expectedDue||r.interval_index!==body.expectedInterval||r.revision!==body.expectedRevision){db.exec('ROLLBACK');return json(res,409,{error:'Повторение уже изменилось в другом окне. Проверьте расписание.'})}
          const current=Date.now(),dueTime=Date.parse(r.due);
          if(!Number.isFinite(dueTime)){db.exec('ROLLBACK');return json(res,409,{error:'Некорректная дата повторения.'})}
          if(['remembered','forgot'].includes(action)&&dueTime>current){db.exec('ROLLBACK');return json(res,409,{error:'Время этого повторения ещё не наступило.'})}
          if(db.prepare('SELECT count(*) AS n FROM review_events').get().n>=MAX_BACKUP_ROWS_PER_TABLE){db.exec('ROLLBACK');return json(res,409,{error:'Достигнут предел истории повторений. Удалите ненужные записи истории.'})}
          const sequence=db.prepare("SELECT seq FROM sqlite_sequence WHERE name='review_events'").get()?.seq??0;
          if(!Number.isSafeInteger(sequence)||sequence>=Number.MAX_SAFE_INTEGER){db.exec('ROLLBACK');return json(res,409,{error:'Достигнут предел идентификаторов истории повторений.'})}
          const intervals=[1,3,7,14,30,60,90];let index=r.interval_index,when;
          if(action==='remembered'){index=Math.min(index+1,intervals.length-1);when=current+intervals[index]*86400000}
          else if(action==='forgot'||action==='reset'){index=0;when=current+86400000}
          else when=Math.max(current,dueTime)+(action==='postpone1'?1:7)*86400000;
          if(!Number.isFinite(when)||when>253402300799999){db.exec('ROLLBACK');return json(res,400,{error:'Дата повторения вне допустимого диапазона.'})}
          const due=new Date(when).toISOString(),revision=r.revision+1,created=now();
          db.prepare('UPDATE reviews SET due=?,interval_index=?,revision=? WHERE lesson=?').run(due,index,revision,r.lesson);
          db.prepare('INSERT INTO review_events(lesson,action,due_before,interval_before,due_after,interval_after,revision,created) VALUES(?,?,?,?,?,?,?,?)').run(r.lesson,action,r.due,r.interval_index,due,index,revision,created);
          db.exec('COMMIT');return json(res,200,{due,interval_index:index,revision});
        }catch(error){db.exec('ROLLBACK');throw error}
      }
      if(req.method==='PUT' && (m=path.match(/^\/api\/settings\/([\w-]+)$/))) {
        if(!['theme','dailyMinutes'].includes(m[1]) || typeof body.value!=='string' || body.value.length>50 || (m[1]==='theme'&&!['dark','light'].includes(body.value)) || (m[1]==='dailyMinutes'&&(!/^\d+$/.test(body.value)||Number(body.value)<5||Number(body.value)>240))) return json(res,400,{error:'Некорректная настройка'});
        db.prepare('INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(m[1],body.value);return json(res,200,{ok:true});
      }
      if(req.method==='POST' && path==='/api/first-setup/complete'){
        if(!firstSetupPath)return json(res,400,{error:'Файл первой настройки недоступен в этом режиме'});
        const setup=writeFirstSetup(firstSetupPath,body,now());
        if(!setup)return json(res,400,{error:'Некорректные результаты первой настройки'});
        if(setup.postgresReady===true&&!setup.skipped?.includes('postgres'))void persistentAutoConnect(true);
        return json(res,200,{completed:true,setup});
      }
      if(req.method==='POST' && path==='/api/first-setup/reset'){
        if(body?.confirmed!==true)return json(res,400,{error:'Подтвердите повторную первую настройку'});
        if(!firstSetupPath||!resetFirstSetup(firstSetupPath,now()))return json(res,400,{error:'Файл первой настройки недоступен в этом режиме'});
        return json(res,200,{completed:false,setup:null});
      }
      if(req.method==='POST' && ['/api/postgres-snapshots/list','/api/postgres-snapshots/save','/api/postgres-snapshots/read','/api/postgres-snapshots/restore','/api/postgres-snapshots/delete'].includes(path)) {
        if(req.headers['x-academy-development-proxy'])return json(res,403,{error:'Снимки доступны только в локальной собранной версии.'});
        if(!req.headers.origin||!/^127\.0\.0\.1:\d+$/.test(host)||req.headers.origin!==`http://${host}`)return json(res,403,{error:'Снимки доступны только через локальный адрес приложения.'});
        const controller=new AbortController();const closed=()=>{if(!res.writableEnded)controller.abort()};res.once('close',closed);if(res.destroyed)controller.abort();
        try{
          if(path.endsWith('/list'))return json(res,200,{ok:true,snapshots:await snapshots.list()});
          if(path.endsWith('/save')){if(body?.confirmed!==true)return json(res,400,{error:'Подтвердите создание снимка.'});if(body?.source!==undefined&&!['temporary','persistent'].includes(body.source))return json(res,400,{error:'Неизвестный источник базы.'});const source=body?.source==='persistent'?persistentPostgres:dockerPostgres;const archive=await source.archive(body?.session,{signal:controller.signal});if(archive.status!==200)return json(res,archive.status,archive.body);if(controller.signal.aborted)return;const saved=await snapshots.save(archive.archive);if(!res.destroyed)return json(res,201,{ok:true,snapshot:saved});return}
          if(path.endsWith('/delete')){if(body?.confirmed!==true)return json(res,400,{error:'Подтвердите удаление снимка.'});await snapshots.delete(body?.id);return json(res,200,{ok:true})}
          if(path.endsWith('/restore')&&body?.confirmed!==true)return json(res,400,{error:'Подтвердите восстановление снимка.'});
          const archive=await snapshots.read(body?.id);
          if(path.endsWith('/read')){if(res.destroyed)return;res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename=academy-postgres.dump','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});return res.end(archive)}
          const result=await dockerPostgres.restore(body?.session,archive,true,{signal:controller.signal});if(!res.destroyed)return json(res,result.status,result.body);
        }catch(e){if(!res.destroyed)return json(res,e.status||503,{error:e.status?e.message:'Не удалось выполнить операцию с локальным снимком.'})}finally{res.off('close',closed)}
        return;
      }
      if(req.method==='POST' && ['/api/persistent-postgres/status','/api/persistent-postgres/start','/api/persistent-postgres/resume','/api/persistent-postgres/session','/api/persistent-postgres/stop','/api/persistent-postgres/query','/api/persistent-postgres/reset','/api/persistent-postgres/archive','/api/persistent-postgres/delete','/api/persistent-postgres/databases','/api/persistent-postgres/select-database','/api/persistent-postgres/acknowledge-restore','/api/persistent-postgres/acknowledge-stop','/api/persistent-postgres/delete-restored'].includes(path)){
        if(req.headers['x-academy-development-proxy'])return json(res,403,{error:'Лаборатория доступна только в локальной собранной версии.'});
        if(!req.headers.origin||!/^127\.0\.0\.1:\d+$/.test(host)||req.headers.origin!==`http://${host}`)return json(res,403,{error:'Лаборатория доступна только через локальный адрес приложения.'});
        const controller=new AbortController();const closed=()=>{if(!res.writableEnded)controller.abort()};res.once('close',closed);if(res.destroyed)controller.abort();
        try{let result;
          if(path.endsWith('/status'))result=await persistentPostgres.status();
          else if(path.endsWith('/start'))result=await persistentPostgres.start(body?.confirmed,{signal:controller.signal});
          else if(path.endsWith('/resume'))result=await persistentPostgres.resume({signal:controller.signal,confirmedCreate:body?.confirmedCreate===true});
          else if(path.endsWith('/session'))result=await persistentPostgres.session(body?.session);
          else if(path.endsWith('/query'))result=await persistentPostgres.query(body?.session,body?.slot,body?.query,{signal:controller.signal});
          else if(path.endsWith('/reset'))result=await persistentPostgres.reset(body?.session,body?.slot);
          else if(path.endsWith('/archive'))result=await persistentPostgres.archive(body?.session,{signal:controller.signal});
          else if(path.endsWith('/delete'))result=await persistentPostgres.deleteDatabase(body?.confirmed);
          else if(path.endsWith('/databases'))result=await persistentPostgres.databases(body?.session);
          else if(path.endsWith('/select-database'))result=await persistentPostgres.selectDatabase(body?.session,body?.database);
          else if(path.endsWith('/acknowledge-restore'))result=await persistentPostgres.acknowledgeRestore(body?.session,body?.confirmed,body?.expectedOperation);
          else if(path.endsWith('/acknowledge-stop'))result=await persistentPostgres.acknowledgeStop(body?.confirmed,body?.expectedOperation);
          else if(path.endsWith('/delete-restored'))result=await persistentPostgres.deleteRestoredDatabase(body?.session,body?.database,body?.confirmed);
          else result=await persistentPostgres.stop(body?.session);
          if(res.destroyed)return;
          if(result.archive){res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename=academy-postgres.dump','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});return res.end(result.archive)}
          return json(res,result.status,result.body);
        }finally{res.off('close',closed)}
      }
      if(req.method==='POST' && ['/api/docker-postgres/status','/api/docker-postgres/recover','/api/docker-postgres/prepare','/api/docker-postgres/start','/api/docker-postgres/session','/api/docker-postgres/stop','/api/docker-postgres/query','/api/docker-postgres/reset','/api/docker-postgres/archive'].includes(path)) {
        if(req.headers['x-academy-development-proxy'])return json(res,403,{error:'Лаборатория доступна только в локальной собранной версии.'});
        if(!req.headers.origin||!/^127\.0\.0\.1:\d+$/.test(host)||req.headers.origin!==`http://${host}`)return json(res,403,{error:'Лаборатория доступна только через локальный адрес приложения.'});
        const controller=new AbortController();const closed=()=>{if(!res.writableEnded)controller.abort()};res.once('close',closed);if(res.destroyed)controller.abort();
        try{
          let result;
          if(path.endsWith('/status'))result=await dockerPostgres.status();
          else if(path.endsWith('/recover'))result=await dockerPostgres.recover(body?.confirmed);
          else if(path.endsWith('/prepare'))result=await dockerPostgres.prepare(body?.confirmed);
          else if(path.endsWith('/start'))result=await dockerPostgres.start(body?.confirmed,{signal:controller.signal});
          else if(path.endsWith('/session'))result=await dockerPostgres.session(body?.session);
          else if(path.endsWith('/query'))result=await dockerPostgres.query(body?.session,body?.slot,body?.query,{signal:controller.signal});
          else if(path.endsWith('/reset'))result=await dockerPostgres.reset(body?.session,body?.slot);
          else if(path.endsWith('/archive'))result=await dockerPostgres.archive(body?.session,{signal:controller.signal});
          else result=await dockerPostgres.stop(body?.session);
          if(res.destroyed){if(path.endsWith('/start')&&result.body?.session)await dockerPostgres.stop(result.body.session);return}
          if(result.archive){res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename=academy-postgres.dump','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});return res.end(result.archive)}
          return json(res,result.status,result.body);
        }finally{res.off('close',closed)}
      }
      if(req.method==='POST' && ['/api/postgres/start','/api/postgres/status','/api/postgres/run','/api/postgres/stop'].includes(path)) {
        if(req.headers['x-academy-development-proxy'])return json(res,403,{error:'Лаборатория доступна только в локальной собранной версии.'});
        const origin=req.headers.origin;if(!origin||!/^127\.0\.0\.1:\d+$/.test(host)||origin!==`http://${host}`)return json(res,403,{error:'Лаборатория доступна только через локальный адрес приложения.'});
        const controller=new AbortController();const closed=()=>{if(!res.writableEnded)controller.abort()};res.once('close',closed);if(res.destroyed)controller.abort();
        try{
          let result;
          if(path==='/api/postgres/start')result=await postgresLab.start(body?.confirmed,{signal:controller.signal});
          else if(path==='/api/postgres/status')result=postgresLab.status(body?.session);
          else if(path==='/api/postgres/run')result=await postgresLab.run(body?.session,body?.query,{signal:controller.signal});
          else result=await postgresLab.stop(body?.session);
          if(res.destroyed){if(path==='/api/postgres/start'&&result.body?.session)await postgresLab.stop(result.body.session);return}
          return json(res,result.status,result.body);
        }finally{res.off('close',closed)}
      }
      if(req.method==='POST' && path==='/api/sql/run') {
        const controller=new AbortController();const closed=()=>{if(!res.writableEnded)controller.abort()};res.once('close',closed);if(res.destroyed)controller.abort();
        try{const result=await runSQL(body.query,{signal:controller.signal});if(!res.destroyed)return json(res,result.ok?200:400,result)}finally{res.off('close',closed)}
        return;
      }
      if(req.method==='GET' && path==='/api/playground/draft') return json(res,200,db.prepare("SELECT code,version FROM drafts WHERE exercise='playground'").get()||{code:null,version:0});
      if(req.method==='PUT' && path==='/api/playground/draft') {
        if(typeof body?.code!=='string'||Buffer.byteLength(body.code)>100000||!Number.isSafeInteger(body.version)||body.version<0||body.version>=Number.MAX_SAFE_INTEGER)return json(res,400,{error:'Некорректный черновик'});
        const version=body.version+1;const result=body.version===0?db.prepare('INSERT OR IGNORE INTO drafts VALUES(?,?,?,?)').run('playground',body.code,version,now()):db.prepare('UPDATE drafts SET code=?,version=?,updated=? WHERE exercise=? AND version=?').run(body.code,version,now(),'playground',body.version);
        if(!result.changes)return json(res,409,{error:'Черновик изменился в другом окне. Скопируйте свой текст перед обновлением.'});
        return json(res,200,{version});
      }
      if(req.method==='POST' && path==='/api/playground/run') {
        if(req.headers['x-academy-development-proxy'])return json(res,403,{error:'Запуск кода через dev-прокси запрещён'});
        const origin=req.headers.origin;
        if(!origin || !/^127\.0\.0\.1:\d+$/.test(req.headers.host||'') || origin!==`http://${req.headers.host}`)return json(res,403,{error:'Runner доступен только через локальный адрес приложения'});
        if(typeof body?.code!=='string'||Buffer.byteLength(body.code)>100000||!['program','format'].includes(body.mode)||(body.stdin!==undefined&&(body.mode!=='program'||!validRunnerStdin(body.stdin)))||(body.args!==undefined&&(body.mode!=='program'||!validRunnerArgs(body.args))))return json(res,400,{error:'Некорректный код, режим, стандартный ввод или аргументы.'});
        const result=await untilDisconnected(res,signal=>runner.run({exercise:'playground',code:body.code,mode:body.mode,...(body.stdin!==undefined?{stdin:body.stdin}:{}),...(body.args!==undefined?{args:body.args}:{}),signal}));
        if(!res.destroyed)return json(res,200,result);return;
      }
      if(req.method==='POST' && path==='/api/application/shutdown') {
        if(req.headers['x-academy-development-proxy'])return json(res,403,{error:'Остановка через dev-прокси запрещена'});
        if(!req.headers.origin||!/^127\.0\.0\.1:\d+$/.test(host)||req.headers.origin!==`http://${host}`)return json(res,403,{error:'Остановка доступна только через локальный адрес приложения'});
        if(body?.confirmed!==true)return json(res,400,{error:'Подтвердите остановку приложения'});
        if(typeof options.onShutdown!=='function')return json(res,503,{error:'Остановка из интерфейса недоступна в этом режиме'});
        if(shutdownQueued)return json(res,409,{error:'Остановка уже запрошена'});
        shutdownQueued=true;
        res.once('finish',()=>{beginDrain();setImmediate(()=>{Promise.resolve().then(()=>options.onShutdown()).catch(e=>{shutdownQueued=false;draining=false;console.error('Не удалось инициировать остановку:',e)})})});
        res.once('close',()=>{if(!res.writableFinished)shutdownQueued=false});
        return json(res,202,{accepted:true,message:'Запрос принят. Это ещё не подтверждение завершения процесса.'});
      }
      if(req.method==='POST' && path==='/api/runner/cleanup') {
        if(req.headers['x-academy-development-proxy'])return json(res,403,{error:'Очистка через dev-прокси запрещена'});
        if(!req.headers.origin||!/^127\.0\.0\.1:\d+$/.test(req.headers.host||'')||req.headers.origin!==`http://${req.headers.host}`)return json(res,403,{error:'Очистка доступна только через локальный адрес приложения'});
        if(body?.confirmed!==true)return json(res,400,{error:'Подтвердите повторную очистку Runner'});
        return json(res,200,await runner.retryCleanup());
      }
      if(req.method==='POST' && path==='/api/runner/image') {
        if(req.headers['x-academy-development-proxy'])return json(res,403,{error:'Загрузка через dev-прокси запрещена'});
        const origin=req.headers.origin;
        if(!origin || !/^127\.0\.0\.1:\d+$/.test(req.headers.host||'') || origin!==`http://${req.headers.host}`)return json(res,403,{error:'Подготовка Runner доступна только локально'});
        if(body.confirmed!==true)return json(res,400,{error:'Необходимо подтвердить загрузку образа'});
        return json(res,200,await runner.prepareImage());
      }
      if(req.method==='GET' && path==='/api/runner') {
        if(req.headers['x-academy-development-proxy']) return json(res,200,{available:false,status:'Runner Unavailable',message:'Запуск кода через dev-прокси отключён. Откройте локальную собранную версию.'});
        return json(res,200,await runner.status());
      }
      if(req.method==='GET' && (m=path.match(/^\/api\/exercises\/([\w-]+)\/attempts$/))) {
        if(!hasExercise(m[1]))return json(res,404,{error:'Задание не найдено'});
        const cursors=url.searchParams.getAll('before');
        if(cursors.length>1||(cursors.length===1&&(!/^[1-9]\d*$/.test(cursors[0])||!Number.isSafeInteger(Number(cursors[0])))))return json(res,400,{error:'Некорректный курсор истории'});
        const rows=cursors.length?db.prepare('SELECT id,exercise,mode,status,created FROM exercise_attempts WHERE exercise=? AND id<? ORDER BY id DESC LIMIT 50').all(m[1],Number(cursors[0])):db.prepare('SELECT id,exercise,mode,status,created FROM exercise_attempts WHERE exercise=? ORDER BY id DESC LIMIT 50').all(m[1]);
        return json(res,200,rows);
      }
      if((m=path.match(/^\/api\/exercises\/([\w-]+)\/attempts\/(\d+)$/)) && ['GET','DELETE'].includes(req.method)) {
        if(!hasExercise(m[1]))return json(res,404,{error:'Задание не найдено'});
        const id=Number(m[2]);if(!Number.isSafeInteger(id)||id<1)return json(res,400,{error:'Некорректный идентификатор попытки'});
        if(req.method==='DELETE'){const deleted=db.prepare('DELETE FROM exercise_attempts WHERE exercise=? AND id=?').run(m[1],id);return deleted.changes?json(res,200,{ok:true}):json(res,404,{error:'Попытка не найдена'})}
        const attempt=db.prepare('SELECT * FROM exercise_attempts WHERE exercise=? AND id=?').get(m[1],id);
        return attempt?json(res,200,attempt):json(res,404,{error:'Попытка не найдена'});
      }
      if(req.method==='POST' && (m=path.match(/^\/api\/exercises\/([\w-]+)\/run$/))) {
        if(req.headers['x-academy-development-proxy'])return json(res,403,{error:'Запуск кода через dev-прокси запрещён'});
        const origin=req.headers.origin;
        if(!origin || !/^127\.0\.0\.1:\d+$/.test(req.headers.host||'') || origin!==`http://${req.headers.host}`)return json(res,403,{error:'Runner доступен только через локальный адрес приложения'});
        if(!hasExercise(m[1]))return json(res,404,{error:'Задание не найдено'});
        if(body?.stdin!==undefined||body?.args!==undefined||typeof body?.code!=='string'||Buffer.byteLength(body.code)>100000||!['open','full'].includes(body.mode))return json(res,400,{error:'Некорректный код или режим проверки; стандартный ввод в заданиях не используется.'});
        const result=await runner.run({exercise:m[1],code:body.code,mode:body.mode});
        let historySaved=false,historyWarning;
        if(!['Runner Unavailable','Internal Error'].includes(result.status)) {
          const saved=db.prepare('INSERT INTO exercise_attempts(exercise,code,mode,status,output,created) SELECT ?,?,?,?,?,? WHERE (SELECT count(*) FROM exercise_attempts)<?').run(m[1],body.code,body.mode,result.status,(result.output||'').slice(0,100000),now(),MAX_BACKUP_ROWS_PER_TABLE);
          historySaved=!!saved.changes;
          if(!historySaved)historyWarning='Достигнут предел истории проверок. Этот результат и возможная отметка решения не сохранены. Удалите ненужные попытки и повторите проверку.';
        }
        return json(res,200,{...result,historySaved,...(historyWarning?{historyWarning}:{})});
      }

      if(path.startsWith('/api/'))return json(res,404,{error:'Маршрут не найден'});
      return serveStatic(req,res,path,options.staticDir||defaultStaticDir);
    } catch(e) { if(!req.aborted)console.error(e); if(!res.headersSent&&!res.destroyed)json(res,500,{error:'Внутренняя ошибка сервера'}); else if(!res.destroyed)res.end(); }
    finally {try{releaseBackupLock?.()}catch(e){console.error('Не удалось освободить блокировку операций:',e)}if(tracked)activeApiRequests--;if(importOwner)backupImportBusy=false;notifyDrain()}
  });
  let closingLabs;
  const closeLabs=()=>{beginDrain();if(!closingLabs)closingLabs=waitForDrain().then(()=>Promise.allSettled([Promise.resolve().then(()=>postgresLab.close()),Promise.resolve().then(()=>dockerPostgres.close()),Promise.resolve().then(()=>persistentPostgres.close()),Promise.resolve().then(()=>sqlChecker.close()),Promise.resolve().then(()=>runner.close?.()),Promise.resolve().then(()=>goDependencies.close?.())])).then(results=>{const errors=results.filter(x=>x.status==='rejected').map(x=>x.reason);if(errors.length)throw new AggregateError(errors,'Не удалось закрыть лаборатории')});return closingLabs};
  server.on('close',()=>{void closeLabs().catch(e=>console.error('Ошибка закрытия лабораторий:',e))});
  return {server,db,closeLabs,beginDrain,waitForDrain};
}
