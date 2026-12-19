import { DatabaseSync } from 'node:sqlite';
import { readFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { migrate } from './database.js';
import { exportBackup, importBackup } from './backup.js';
import { createDockerRunner } from './runner.js';
import { createSafetyBackup } from './local-backup.js';
import { validDate,validatePlan } from './daily-plans.js';
import { validDiagnosticSnapshot } from './diagnostic.js';
import { validateExams,publicExam,gradeExam,examSessionView } from './exams.js';
import { validateDesign } from './designs.js';
import { runSQL } from './sql.js';
import { serveStatic, defaultStaticDir } from './static.js';
import { randomUUID } from 'node:crypto';

const catalog = JSON.parse(readFileSync(new URL('../content/catalog.json', import.meta.url), 'utf8'));
const examBank = JSON.parse(readFileSync(new URL('../content/exams.json',import.meta.url),'utf8'));
const examErrors=validateExams(examBank,catalog);if(examErrors.length)throw new Error('Некорректный банк экзаменов: '+examErrors.join('; '));
const json = (res, code, data) => { res.writeHead(code, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}); res.end(JSON.stringify(data)); };
export function createApp(dbPath = ':memory:', options = {}) {
  const runner = options.runner || createDockerRunner({enabled:process.env.ACADEMY_DISABLE_DOCKER_RUNNER!=='1'});
  const existed=dbPath!==':memory:' && existsSync(dbPath);
  const db = new DatabaseSync(dbPath);
  try {
    const version=db.prepare('PRAGMA user_version').get().user_version;
    if(existed && version>=0 && version<6) createSafetyBackup(db,dbPath,'migration');
    migrate(db);
  } catch (error) { db.close(); throw error; }
  const lesson = id => catalog.lessons.find(x => x.id === id);
  const now = () => new Date().toISOString();
  const server = createServer(async (req,res) => {
    try {
      // This is a local-only service. Reject rebinding attempts using non-loopback Host names.
      const host=req.headers.host||'';
      if(!/^(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/i.test(host))return json(res,403,{error:'Допускаются только локальные адреса'});
      const url = new URL(req.url, 'http://localhost'); const path = url.pathname;
      if(req.method==='GET' && path==='/api/health')return json(res,200,{name:'go-backend-academy',status:'ok'});
      if (path.startsWith('/api/') && !['GET','HEAD'].includes(req.method)) {
        // Browser writes require JSON plus a same-origin request; the Vite proxy forwards its origin.
        const origin = req.headers.origin;
        if (origin) { try { if(new URL(origin).host !== host || new URL(origin).protocol !== 'http:') return json(res,403,{error:'Origin не разрешён'}); } catch { return json(res,403,{error:'Origin не разрешён'}); } }
        if (!req.headers['content-type']?.startsWith('application/json')) return json(res,415,{error:'Ожидается JSON'});
      }
      let body = {};
      if (!['GET','HEAD'].includes(req.method)) {
        let raw=''; for await (const chunk of req) { raw += chunk; if (raw.length > (path==='/api/backup/import' ? 5000000 : 200000)) return json(res,413,{error:'Слишком большой запрос'}); }
        try { body = JSON.parse(raw || '{}'); } catch { return json(res,400,{error:'Некорректный JSON'}); }
      }
      if (req.method==='GET' && path==='/api/catalog') {
        return json(res,200,{...catalog,lessons:catalog.lessons.map(l=>({...l,question:{prompt:l.question.prompt,options:l.question.options},exercise:l.exercise && {...l.exercise,solution:undefined}}))});
      }
      if(req.method==='GET' && path==='/api/exam-sessions') {
        const rows=db.prepare('SELECT * FROM exam_sessions ORDER BY updated DESC,rowid DESC LIMIT 100').all();
        return json(res,200,rows.map(row=>{const x=examSessionView(row);return {id:x.id,status:x.status,version:x.version,created:x.created,updated:x.updated,title:x.exam.title,examId:x.exam.id,correct:x.result?.correct,total:x.exam.questions.length}}));
      }
      if(req.method==='POST' && path==='/api/exam-sessions') {
        const exam=examBank.exams.find(e=>e.id===body?.examId);if(!exam)return json(res,404,{error:'Экзамен не найден'});
        const id=randomUUID(),created=now(),answers=Array(exam.questions.length).fill(null);
        const inserted=db.prepare("INSERT INTO exam_sessions SELECT ?,?,?,'active',1,?,? WHERE (SELECT count(*) FROM exam_sessions)<10000").run(id,JSON.stringify(exam),JSON.stringify(answers),created,created);
        if(!inserted.changes)return json(res,409,{error:'Достигнут предел истории. Удалите ненужные попытки.'});
        return json(res,201,examSessionView(db.prepare('SELECT * FROM exam_sessions WHERE id=?').get(id)));
      }
      const sessionMatch=path.match(/^\/api\/exam-sessions\/([a-zA-Z0-9_-]{1,64})$/);
      if(sessionMatch){
        const row=db.prepare('SELECT * FROM exam_sessions WHERE id=?').get(sessionMatch[1]);if(!row)return json(res,404,{error:'Попытка не найдена'});
        if(req.method==='GET')return json(res,200,examSessionView(row));
        if(req.method==='PUT'||req.method==='DELETE'){
          if(!Number.isSafeInteger(body?.version)||body.version<1)return json(res,400,{error:'Некорректная версия попытки'});
          if(body.version!==row.version)return json(res,409,{error:'Попытка изменена в другом окне. Обновите её перед продолжением.'});
          if(req.method==='DELETE'){
            const deleted=db.prepare('DELETE FROM exam_sessions WHERE id=? AND version=?').run(row.id,row.version);
            return deleted.changes?json(res,200,{ok:true}):json(res,409,{error:'Попытка изменена в другом окне.'});
          }
          if(row.status!=='active')return json(res,409,{error:'Попытка уже завершена.'});
          const exam=JSON.parse(row.snapshot),answers=body.answers;
          if(!Array.isArray(answers)||answers.length!==exam.questions.length||answers.some((a,i)=>a!==null&&(!Number.isInteger(a)||a<0||a>=exam.questions[i].options.length))||typeof body.finish!=='boolean')return json(res,400,{error:'Некорректные ответы'});
          if(body.finish&&answers.some(a=>a===null))return json(res,400,{error:'Перед завершением ответьте на все вопросы.'});
          const updated=now(),status=body.finish?'completed':'active';
          const change=db.prepare("UPDATE exam_sessions SET answers=?,status=?,version=version+1,updated=? WHERE id=? AND version=? AND status='active'").run(JSON.stringify(answers),status,updated,row.id,row.version);
          if(!change.changes)return json(res,409,{error:'Попытка изменена в другом окне.'});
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
        return json(res,200,rows.map(row=>({...row,snapshot:JSON.parse(row.snapshot)})));
      }
      const diagnosticId=path.match(/^\/api\/diagnostic\/attempts\/([a-zA-Z0-9_-]{1,64})$/);
      if(req.method==='DELETE' && diagnosticId) {
        const result=db.prepare('DELETE FROM diagnostic_attempts WHERE id=?').run(diagnosticId[1]);
        return result.changes?json(res,200,{ok:true}):json(res,404,{error:'Попытка не найдена'});
      }
      if(req.method==='POST' && path==='/api/diagnostic') {
        const module=catalog.modules.find(m=>m.id===body?.module);
        if(!module)return json(res,400,{error:'Выберите модуль'});
        const questions=module.lessons.map(id=>lesson(id));
        if(!Array.isArray(body.answers)||body.answers.length!==questions.length || body.answers.some((a,i)=>!Number.isInteger(a)||a<0||a>=questions[i].question.options.length))return json(res,400,{error:'Ответьте на каждый вопрос модуля'});
        const snapshot={moduleTitle:module.title,results:questions.map((l,i)=>({lesson:l.id,title:l.title,correct:body.answers[i]===l.question.answer,explanation:l.question.explanation}))};
        if(!validDiagnosticSnapshot(snapshot))return json(res,500,{error:'Вопросы модуля имеют неподдерживаемый формат'});
        const id=randomUUID(),created=now();
        // Cap storage to keep backups importable; never silently delete earlier attempts.
        const saved=db.prepare('INSERT INTO diagnostic_attempts(id,module,snapshot,created) SELECT ?,?,?,? WHERE (SELECT count(*) FROM diagnostic_attempts)<10000').run(id,module.id,JSON.stringify(snapshot),created);
        if(!saved.changes)return json(res,409,{error:'Достигнут предел истории самопроверок. Удалите ненужные попытки.'});
        return json(res,200,{id,module:module.id,created,...snapshot,total:snapshot.results.length,correct:snapshot.results.filter(r=>r.correct).length});
      }
      if (req.method==='GET' && path==='/api/state') return json(res,200,{
        progress:db.prepare('SELECT * FROM progress').all(),drafts:db.prepare('SELECT * FROM drafts').all(),notes:db.prepare('SELECT * FROM notes').all(),bookmarks:db.prepare('SELECT * FROM bookmarks').all(),reviews:db.prepare('SELECT * FROM reviews').all(),settings:db.prepare('SELECT * FROM settings').all(),solved:db.prepare("SELECT DISTINCT exercise FROM exercise_attempts WHERE mode='full' AND status='Accepted'").all()
      });
      if(req.method==='GET' && path==='/api/backup') return json(res,200,exportBackup(db));
      if(req.method==='POST' && path==='/api/backup/import') {
        try { importBackup(db,body,catalog,()=>createSafetyBackup(db,dbPath,'import')); return json(res,200,{ok:true}); }
        catch(error) { return json(res,400,{error:`Не удалось импортировать копию: ${error.message}`}); }
      }
      if(req.method==='GET' && /^\/api\/daily-plans\//.test(path)) {
        const date=path.slice('/api/daily-plans/'.length);if(!validDate(date))return json(res,400,{error:'Некорректная дата плана'});
        const row=db.prepare('SELECT * FROM daily_plans WHERE date=?').get(date);
        return row?json(res,200,{...row,items:JSON.parse(row.items)}):json(res,200,{date,version:0,minutes:null,items:null});
      }
      if(req.method==='PUT' && /^\/api\/daily-plans\//.test(path)) {
        const date=path.slice('/api/daily-plans/'.length);const error=validatePlan(date,body.minutes,body.items,catalog);
        if(error||!Number.isSafeInteger(body.version)||body.version<0)return json(res,400,{error:error||'Некорректная версия'});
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
        const error=validateDesign(body.title,body.diagram);if(error)return json(res,400,{error});
        const id=randomUUID(), updated=now();db.prepare('INSERT INTO design_solutions VALUES(?,?,?,?,?)').run(id,body.title,JSON.stringify(body.diagram),1,updated);
        return json(res,201,{id,version:1,updated});
      }
      let m;
      if((m=path.match(/^\/api\/designs\/([a-zA-Z0-9_-]+)$/))) {
        if(req.method==='GET') {const row=db.prepare('SELECT * FROM design_solutions WHERE id=?').get(m[1]);if(!row)return json(res,404,{error:'Схема не найдена'});return json(res,200,{...row,diagram:JSON.parse(row.diagram)});}
        if(req.method==='PUT') {
          const error=validateDesign(body.title,body.diagram);if(error||!Number.isSafeInteger(body.version)||body.version<1)return json(res,400,{error:error||'Некорректная версия'});
          const updated=now();const result=db.prepare('UPDATE design_solutions SET title=?,diagram=?,version=version+1,updated=? WHERE id=? AND version=?').run(body.title,JSON.stringify(body.diagram),updated,m[1],body.version);
          if(!result.changes) return json(res,409,{error:'Схема изменена или удалена в другом окне. Сохраните копию перед обновлением.'});
          return json(res,200,{id:m[1],version:body.version+1,updated});
        }
        if(req.method==='DELETE') {
          if(!Number.isSafeInteger(body.version)||body.version<1)return json(res,400,{error:'Некорректная версия'});
          const result=db.prepare('DELETE FROM design_solutions WHERE id=? AND version=?').run(m[1],body.version);
          return result.changes?json(res,200,{ok:true}):json(res,409,{error:'Схема изменена или удалена в другом окне'});
        }
      }
      if (req.method==='POST' && (m=path.match(/^\/api\/lessons\/([\w-]+)\/quiz$/))) {
        const l=lesson(m[1]); if (!l) return json(res,404,{error:'Урок не найден'});
        if (!Number.isInteger(body.answer) || body.answer<0 || body.answer>=l.question.options.length) return json(res,400,{error:'Выберите вариант'});
        const correct=body.answer===l.question.answer;
        if(correct) { db.prepare(`INSERT INTO progress(lesson,quiz_passed,updated) VALUES(?,1,?) ON CONFLICT(lesson) DO UPDATE SET quiz_passed=1,updated=excluded.updated`).run(l.id,now()); }
        return json(res,200,{correct,explanation:l.question.explanation});
      }
      if (req.method==='POST' && (m=path.match(/^\/api\/lessons\/([\w-]+)\/complete$/))) {
        const l=lesson(m[1]); if(!l)return json(res,404,{error:'Урок не найден'});
        db.prepare(`INSERT INTO progress(lesson,completed,updated) VALUES(?,1,?) ON CONFLICT(lesson) DO UPDATE SET completed=1,updated=excluded.updated`).run(l.id,now());
        const due = new Date(Date.now()+86400000).toISOString(); db.prepare('INSERT OR IGNORE INTO reviews(lesson,due) VALUES(?,?)').run(l.id,due);
        return json(res,200,{ok:true,due:db.prepare('SELECT due FROM reviews WHERE lesson=?').get(l.id).due});
      }
      if(req.method==='PUT' && (m=path.match(/^\/api\/drafts\/([\w-]+)$/))) {
        if(!catalog.lessons.some(l=>l.exercise?.id===m[1])) return json(res,404,{error:'Задание не найдено'});
        if(typeof body.code!=='string' || !Number.isInteger(body.version) || body.version<0) return json(res,400,{error:'Некорректный черновик'});
        // Compare-and-swap is performed by SQLite, not a read followed by an unconditional write.
        const version=body.version+1;
        const result=body.version===0
          ? db.prepare('INSERT OR IGNORE INTO drafts VALUES(?,?,?,?)').run(m[1],body.code,version,now())
          : db.prepare('UPDATE drafts SET code=?,version=?,updated=? WHERE exercise=? AND version=?').run(body.code,version,now(),m[1],body.version);
        if(result.changes!==1) {
          const current=db.prepare('SELECT * FROM drafts WHERE exercise=?').get(m[1]);
          return json(res,409,{error:'Черновик изменился. Скопируйте свой текст перед обновлением страницы.',current});
        }
        return json(res,200,{version});
      }
      if(req.method==='PUT' && (m=path.match(/^\/api\/notes\/([\w-]+)$/))) {
        if(!lesson(m[1]) || typeof body.text!=='string') return json(res,400,{error:'Некорректная заметка'});
        db.prepare('INSERT INTO notes VALUES(?,?,?) ON CONFLICT(lesson) DO UPDATE SET text=excluded.text,updated=excluded.updated').run(m[1],body.text,now()); return json(res,200,{ok:true});
      }
      if(req.method==='POST' && (m=path.match(/^\/api\/bookmarks\/([\w-]+)$/))) {
        if(!lesson(m[1])) return json(res,404,{error:'Урок не найден'});
        const found=db.prepare('SELECT 1 FROM bookmarks WHERE lesson=?').get(m[1]);
        if(found) db.prepare('DELETE FROM bookmarks WHERE lesson=?').run(m[1]); else db.prepare('INSERT INTO bookmarks VALUES(?)').run(m[1]);
        return json(res,200,{bookmarked:!found});
      }
      if(req.method==='POST' && (m=path.match(/^\/api\/reviews\/([\w-]+)$/))) {
        if(typeof body?.remembered!=='boolean'||typeof body.expectedDue!=='string'||body.expectedDue.length>40||!Number.isInteger(body.expectedInterval)||body.expectedInterval<0||body.expectedInterval>6)return json(res,400,{error:'Некорректные данные повторения'});
        const r=db.prepare('SELECT * FROM reviews WHERE lesson=?').get(m[1]);
        if(!r)return json(res,404,{error:'Повторение не найдено'});
        if(r.due!==body.expectedDue||r.interval_index!==body.expectedInterval)return json(res,409,{error:'Повторение уже изменилось в другом окне. Проверьте расписание.'});
        const current=Date.now(), dueTime=Date.parse(r.due);
        if(!Number.isFinite(dueTime)||dueTime>current)return json(res,409,{error:'Время этого повторения ещё не наступило.'});
        const intervals=[1,3,7,14,30,60,90];const index=body.remembered?Math.min(r.interval_index+1,intervals.length-1):0;const due=new Date(current+intervals[index]*86400000).toISOString();
        const updated=db.prepare('UPDATE reviews SET due=?, interval_index=? WHERE lesson=? AND due=? AND interval_index=?').run(due,index,m[1],r.due,r.interval_index);
        if(!updated.changes)return json(res,409,{error:'Повторение уже изменилось. Обновите список.'});
        return json(res,200,{due,interval_index:index});
      }
      if(req.method==='PUT' && (m=path.match(/^\/api\/settings\/([\w-]+)$/))) {
        if(!['theme','dailyMinutes'].includes(m[1]) || typeof body.value!=='string' || body.value.length>50 || (m[1]==='theme'&&!['dark','light'].includes(body.value)) || (m[1]==='dailyMinutes'&&(!/^\d+$/.test(body.value)||Number(body.value)<5||Number(body.value)>240))) return json(res,400,{error:'Некорректная настройка'});
        db.prepare('INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(m[1],body.value);return json(res,200,{ok:true});
      }
      if(req.method==='POST' && path==='/api/sql/run') {
        const result=await runSQL(body.query);return json(res,result.ok?200:400,result);
      }
      if(req.method==='GET' && path==='/api/playground/draft') return json(res,200,db.prepare("SELECT code,version FROM drafts WHERE exercise='playground'").get()||{code:null,version:0});
      if(req.method==='PUT' && path==='/api/playground/draft') {
        if(typeof body.code!=='string'||Buffer.byteLength(body.code)>100000||!Number.isSafeInteger(body.version)||body.version<0)return json(res,400,{error:'Некорректный черновик'});
        const version=body.version+1;const result=body.version===0?db.prepare('INSERT OR IGNORE INTO drafts VALUES(?,?,?,?)').run('playground',body.code,version,now()):db.prepare('UPDATE drafts SET code=?,version=?,updated=? WHERE exercise=? AND version=?').run(body.code,version,now(),'playground',body.version);
        if(!result.changes)return json(res,409,{error:'Черновик изменился в другом окне. Скопируйте свой текст перед обновлением.'});
        return json(res,200,{version});
      }
      if(req.method==='POST' && path==='/api/playground/run') {
        if(req.headers['x-academy-development-proxy'])return json(res,403,{error:'Запуск кода через dev-прокси запрещён'});
        const origin=req.headers.origin;
        if(!origin || !/^127\.0\.0\.1:\d+$/.test(req.headers.host||'') || origin!==`http://${req.headers.host}`)return json(res,403,{error:'Runner доступен только через локальный адрес приложения'});
        if(typeof body.code!=='string'||Buffer.byteLength(body.code)>100000||!['program','format'].includes(body.mode))return json(res,400,{error:'Некорректный код или режим'});
        return json(res,200,await runner.run({exercise:'playground',code:body.code,mode:body.mode}));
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
        if(!catalog.lessons.some(l=>l.exercise?.id===m[1]))return json(res,404,{error:'Задание не найдено'});
        return json(res,200,db.prepare('SELECT id,exercise,mode,status,created FROM exercise_attempts WHERE exercise=? ORDER BY id DESC LIMIT 50').all(m[1]));
      }
      if(req.method==='GET' && (m=path.match(/^\/api\/exercises\/([\w-]+)\/attempts\/(\d+)$/))) {
        const attempt=db.prepare('SELECT * FROM exercise_attempts WHERE exercise=? AND id=?').get(m[1],Number(m[2]));
        return attempt?json(res,200,attempt):json(res,404,{error:'Попытка не найдена'});
      }
      if(req.method==='POST' && (m=path.match(/^\/api\/exercises\/([\w-]+)\/run$/))) {
        if(req.headers['x-academy-development-proxy'])return json(res,403,{error:'Запуск кода через dev-прокси запрещён'});
        const origin=req.headers.origin;
        if(!origin || !/^127\.0\.0\.1:\d+$/.test(req.headers.host||'') || origin!==`http://${req.headers.host}`)return json(res,403,{error:'Runner доступен только через локальный адрес приложения'});
        if(!catalog.lessons.some(l=>l.exercise?.id===m[1]))return json(res,404,{error:'Задание не найдено'});
        if(typeof body.code!=='string'||Buffer.byteLength(body.code)>100000||!['open','full'].includes(body.mode))return json(res,400,{error:'Некорректный код или режим проверки'});
        const result=await runner.run({exercise:m[1],code:body.code,mode:body.mode});
        if(!['Runner Unavailable','Internal Error'].includes(result.status)) db.prepare('INSERT INTO exercise_attempts(exercise,code,mode,status,output,created) VALUES(?,?,?,?,?,?)').run(m[1],body.code,body.mode,result.status,(result.output||'').slice(0,100000),now());
        return json(res,200,result);
      }

      if(path.startsWith('/api/'))return json(res,404,{error:'Маршрут не найден'});
      return serveStatic(req,res,path,options.staticDir||defaultStaticDir);
    } catch(e) { console.error(e); if(!res.headersSent)json(res,500,{error:'Внутренняя ошибка сервера'}); else res.end(); }
  });
  return {server,db};
}
