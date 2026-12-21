import {randomUUID} from 'node:crypto';
import {derivePracticeCompletions} from '../shared/practice-completions.js';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
// Schema migrations run atomically. Never silently downgrade a newer database.
export function migrate(db) {
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
  const version = db.prepare('PRAGMA user_version').get().user_version;
  if (version > 19) throw new Error(`База версии ${version} новее поддерживаемой версии 19`);
  if (version === 0) {
    db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS progress (lesson TEXT PRIMARY KEY, completed INTEGER NOT NULL DEFAULT 0, quiz_passed INTEGER NOT NULL DEFAULT 0, updated TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS drafts (exercise TEXT PRIMARY KEY, code TEXT NOT NULL, version INTEGER NOT NULL, updated TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS notes (lesson TEXT PRIMARY KEY, text TEXT NOT NULL, updated TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS bookmarks (lesson TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS reviews (lesson TEXT PRIMARY KEY, due TEXT NOT NULL, interval_index INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      PRAGMA user_version=1;
      COMMIT;`);
  }
  if (version < 2) {
    db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS exercise_attempts (
        id INTEGER PRIMARY KEY AUTOINCREMENT, exercise TEXT NOT NULL, code TEXT NOT NULL,
        mode TEXT NOT NULL, status TEXT NOT NULL, output TEXT NOT NULL, created TEXT NOT NULL
      );
      PRAGMA user_version=2;
      COMMIT;`);
  }
  if (version < 3) {
    db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS design_solutions (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, diagram TEXT NOT NULL,
        version INTEGER NOT NULL, updated TEXT NOT NULL
      );
      PRAGMA user_version=3;
      COMMIT;`);
  }
  if (version < 4) {
    db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS daily_plans (
        date TEXT PRIMARY KEY, minutes INTEGER NOT NULL, items TEXT NOT NULL,
        version INTEGER NOT NULL, updated TEXT NOT NULL
      );
      PRAGMA user_version=4;
      COMMIT;`);
  }
  if (version < 5) {
    db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS diagnostic_attempts (
        id TEXT PRIMARY KEY, module TEXT NOT NULL, snapshot TEXT NOT NULL, created TEXT NOT NULL
      );
      PRAGMA user_version=5;
      COMMIT;`);
  }
  if (version < 6) {
    db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS exam_sessions (
        id TEXT PRIMARY KEY, snapshot TEXT NOT NULL, answers TEXT NOT NULL,
        status TEXT NOT NULL, version INTEGER NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL
      );
      PRAGMA user_version=6;
      COMMIT;`);
  }

  if (version < 7) {
    const hasRevision=db.prepare('PRAGMA table_info(reviews)').all().some(column=>column.name==='revision');
    db.exec('BEGIN IMMEDIATE');
    try {
      if(!hasRevision)db.exec('ALTER TABLE reviews ADD COLUMN revision INTEGER NOT NULL DEFAULT 0');
      db.exec(`CREATE TABLE IF NOT EXISTS review_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT, lesson TEXT NOT NULL, action TEXT NOT NULL,
        due_before TEXT NOT NULL, interval_before INTEGER NOT NULL,
        due_after TEXT NOT NULL, interval_after INTEGER NOT NULL,
        revision INTEGER NOT NULL, created TEXT NOT NULL, UNIQUE(lesson,revision)
      );`);
      const kind=db.prepare("SELECT type FROM sqlite_master WHERE name='review_events'").get()?.type;
      const columns=new Set(db.prepare('PRAGMA table_info(review_events)').all().map(column=>column.name));
      if(kind!=='table'||!['id','lesson','action','due_before','interval_before','due_after','interval_after','revision','created'].every(name=>columns.has(name)))throw new Error('Некорректная таблица истории повторений');
      db.exec('PRAGMA user_version=7; COMMIT');
    } catch(error) {db.exec('ROLLBACK');throw error}
  }

  if (version < 8) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const columns=new Set(db.prepare('PRAGMA table_info(exam_sessions)').all().map(c=>c.name));
      if(!columns.has('deadline'))db.exec('ALTER TABLE exam_sessions ADD COLUMN deadline TEXT');
      if(!columns.has('finished_reason'))db.exec('ALTER TABLE exam_sessions ADD COLUMN finished_reason TEXT');
      const meta=db.prepare('PRAGMA table_info(exam_sessions)').all();
      if(db.prepare("SELECT type FROM sqlite_master WHERE name='exam_sessions'").get()?.type!=='table'||['deadline','finished_reason'].some(name=>!meta.some(c=>c.name===name&&c.type.toUpperCase()==='TEXT'&&!c.notnull)))throw new Error('Некорректная таблица экзаменов');
      db.exec("UPDATE exam_sessions SET finished_reason='submitted' WHERE status='completed' AND finished_reason IS NULL");
      db.exec('PRAGMA user_version=8; COMMIT');
    } catch(error){db.exec('ROLLBACK');throw error}
  }

  if (version < 9) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS go_projects (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, files TEXT NOT NULL,
        version INTEGER NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL
      )`);
      const kind=db.prepare("SELECT type FROM sqlite_master WHERE name='go_projects'").get()?.type;
      const columns=new Set(db.prepare('PRAGMA table_info(go_projects)').all().map(c=>c.name));
      if(kind!=='table'||!['id','title','files','version','created','updated'].every(name=>columns.has(name)))throw new Error('Некорректная таблица проектов Go');
      db.exec('PRAGMA user_version=9; COMMIT');
    } catch(error){db.exec('ROLLBACK');throw error}
  }

  if (version < 10) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS project_attempts (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL, project_title TEXT NOT NULL,
        assignment_id TEXT NOT NULL, assignment_title TEXT NOT NULL, files TEXT NOT NULL,
        status TEXT NOT NULL, message TEXT NOT NULL, output TEXT NOT NULL, created TEXT NOT NULL
      )`);
      const kind=db.prepare("SELECT type FROM sqlite_master WHERE name='project_attempts'").get()?.type;
      const columns=new Set(db.prepare('PRAGMA table_info(project_attempts)').all().map(c=>c.name));
      if(kind!=='table'||!['id','project_id','project_title','assignment_id','assignment_title','files','status','message','output','created'].every(name=>columns.has(name)))throw new Error('Некорректная таблица попыток проектов');
      db.exec('PRAGMA user_version=10; COMMIT');
    } catch(error){db.exec('ROLLBACK');throw error}
  }

  if (version < 11) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS sql_attempts (
        id TEXT PRIMARY KEY, assignment_id TEXT NOT NULL, assignment_title TEXT NOT NULL,
        query TEXT NOT NULL, status TEXT NOT NULL, message TEXT NOT NULL, created TEXT NOT NULL
      )`);
      db.exec(`CREATE TABLE IF NOT EXISTS sql_assignment_drafts (
        assignment_id TEXT PRIMARY KEY, query TEXT NOT NULL, version INTEGER NOT NULL, updated TEXT NOT NULL
      )`);
      const draftKind=db.prepare("SELECT type FROM sqlite_master WHERE name='sql_assignment_drafts'").get()?.type;
      const draftColumns=new Set(db.prepare('PRAGMA table_info(sql_assignment_drafts)').all().map(c=>c.name));
      if(draftKind!=='table'||!['assignment_id','query','version','updated'].every(name=>draftColumns.has(name)))throw new Error('Некорректная таблица SQL-черновиков');
      const kind=db.prepare("SELECT type FROM sqlite_master WHERE name='sql_attempts'").get()?.type;
      const columns=new Set(db.prepare('PRAGMA table_info(sql_attempts)').all().map(c=>c.name));
      if(kind!=='table'||!['id','assignment_id','assignment_title','query','status','message','created'].every(name=>columns.has(name)))throw new Error('Некорректная таблица SQL-попыток');
      db.exec('PRAGMA user_version=11; COMMIT');
    } catch(error){db.exec('ROLLBACK');throw error}
  }

  if (version < 12) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS practice_completions (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, assignment_id TEXT NOT NULL,
        assignment_title TEXT NOT NULL, attempt_id TEXT NOT NULL, completed TEXT NOT NULL
      )`);
      const kind=db.prepare("SELECT type FROM sqlite_master WHERE name='practice_completions'").get()?.type;
      const columns=new Set(db.prepare('PRAGMA table_info(practice_completions)').all().map(c=>c.name));
      if(kind!=='table'||!['id','kind','assignment_id','assignment_title','attempt_id','completed'].every(c=>columns.has(c)))throw new Error('Некорректная таблица практического прогресса');
      const rows=derivePracticeCompletions(db.prepare('SELECT * FROM project_attempts').all(),db.prepare('SELECT * FROM sql_attempts').all());
      const insert=db.prepare('INSERT OR IGNORE INTO practice_completions(id,kind,assignment_id,assignment_title,attempt_id,completed) VALUES(?,?,?,?,?,?)');
      for(const r of rows)insert.run(r.id,r.kind,r.assignment_id,r.assignment_title,r.attempt_id,r.completed);
      db.exec('PRAGMA user_version=12; COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error}
  }

  if (version < 13) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS design_case_drafts (
        case_id TEXT PRIMARY KEY, case_snapshot TEXT NOT NULL, content TEXT NOT NULL, version INTEGER NOT NULL, updated TEXT NOT NULL
      ); CREATE TABLE IF NOT EXISTS design_case_attempts (
        id TEXT PRIMARY KEY, case_id TEXT NOT NULL, case_snapshot TEXT NOT NULL, content TEXT NOT NULL, design_title TEXT NOT NULL, diagram TEXT NOT NULL, draft_version INTEGER NOT NULL, created TEXT NOT NULL
      )`);
      for(const [table,expected] of [['design_case_drafts',['case_id','case_snapshot','content','version','updated']],['design_case_attempts',['id','case_id','case_snapshot','content','design_title','diagram','draft_version','created']]]){
        const kind=db.prepare('SELECT type FROM sqlite_master WHERE name=?').get(table)?.type,columns=new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(c=>c.name));
        if(kind!=='table'||!expected.every(c=>columns.has(c)))throw new Error('Некорректная таблица кейсов System Design');
      }
      db.exec('PRAGMA user_version=13; COMMIT');
    } catch(error){db.exec('ROLLBACK');throw error}
  }

  if (version < 14) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS flashcards (
        id TEXT PRIMARY KEY, front TEXT NOT NULL, back TEXT NOT NULL, lesson TEXT, due TEXT NOT NULL,
        interval_index INTEGER NOT NULL, version INTEGER NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL
      ); CREATE TABLE IF NOT EXISTS flashcard_events (
        id TEXT PRIMARY KEY, card_id TEXT NOT NULL, front TEXT NOT NULL, action TEXT NOT NULL,
        due_before TEXT NOT NULL, due_after TEXT NOT NULL, interval_before INTEGER NOT NULL,
        interval_after INTEGER NOT NULL, card_version INTEGER NOT NULL, created TEXT NOT NULL
      )`);
      for(const [table,expected] of [['flashcards',['id','front','back','lesson','due','interval_index','version','created','updated']],['flashcard_events',['id','card_id','front','action','due_before','due_after','interval_before','interval_after','card_version','created']]]){
        const kind=db.prepare('SELECT type FROM sqlite_master WHERE name=?').get(table)?.type,columns=new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(c=>c.name));
        if(kind!=='table'||!expected.every(c=>columns.has(c)))throw new Error('Некорректная таблица карточек');
      }
      db.exec('PRAGMA user_version=14; COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error}
  }

  if (version < 15) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec('CREATE TABLE IF NOT EXISTS project_attempt_modules (attempt_id TEXT PRIMARY KEY, proxy TEXT NOT NULL)');
      const kind=db.prepare("SELECT type FROM sqlite_master WHERE name='project_attempt_modules'").get()?.type;
      const columns=db.prepare('PRAGMA table_info(project_attempt_modules)').all();
      if(kind!=='table'||!columns.some(c=>c.name==='attempt_id'&&c.type.toUpperCase()==='TEXT'&&c.pk===1)||!columns.some(c=>c.name==='proxy'&&c.type.toUpperCase()==='TEXT'&&c.notnull===1))throw Error('Некорректная таблица зависимостей попыток');
      db.exec('PRAGMA user_version=15; COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error}
  }

  if (version < 16) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec('CREATE TABLE IF NOT EXISTS go_project_modules (project_id TEXT PRIMARY KEY, proxy TEXT NOT NULL)');
      const kind=db.prepare("SELECT type FROM sqlite_master WHERE name='go_project_modules'").get()?.type;
      const columns=db.prepare('PRAGMA table_info(go_project_modules)').all();
      if(kind!=='table'||!columns.some(c=>c.name==='project_id'&&c.type.toUpperCase()==='TEXT'&&c.pk===1)||!columns.some(c=>c.name==='proxy'&&c.type.toUpperCase()==='TEXT'&&c.notnull===1))throw Error('Некорректная таблица зависимостей проектов');
      db.exec('PRAGMA user_version=16; COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error}
  }

  if (version < 17) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec('CREATE TABLE IF NOT EXISTS lesson_quiz_passes (lesson TEXT PRIMARY KEY, revision INTEGER NOT NULL, passed_at TEXT NOT NULL)');
      const kind=db.prepare("SELECT type FROM sqlite_master WHERE name='lesson_quiz_passes'").get()?.type;
      const columns=db.prepare('PRAGMA table_info(lesson_quiz_passes)').all();
      if(kind!=='table'||!columns.some(c=>c.name==='lesson'&&c.type.toUpperCase()==='TEXT'&&c.pk===1)||!columns.some(c=>c.name==='revision'&&c.type.toUpperCase()==='INTEGER'&&c.notnull===1)||!columns.some(c=>c.name==='passed_at'&&c.type.toUpperCase()==='TEXT'&&c.notnull===1))throw Error('Некорректная таблица версий мини-тестов');
      db.exec('PRAGMA user_version=17; COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error}
  }

  if (version < 18) {
    db.exec('BEGIN IMMEDIATE');try{
      db.exec('CREATE TABLE IF NOT EXISTS lesson_quiz_attempts (id TEXT PRIMARY KEY, lesson TEXT NOT NULL, snapshot TEXT NOT NULL, bytes INTEGER NOT NULL, created TEXT NOT NULL)');
      const kind=db.prepare("SELECT type FROM sqlite_master WHERE name='lesson_quiz_attempts'").get()?.type,cols=db.prepare('PRAGMA table_info(lesson_quiz_attempts)').all();
      if(kind!=='table'||!cols.some(c=>c.name==='id'&&c.type.toUpperCase()==='TEXT'&&c.pk===1)||!['lesson','snapshot','created'].every(name=>cols.some(c=>c.name===name&&c.type.toUpperCase()==='TEXT'&&c.notnull===1))||!cols.some(c=>c.name==='bytes'&&c.type.toUpperCase()==='INTEGER'&&c.notnull===1))throw Error('Некорректная таблица истории мини-тестов');
      db.exec('PRAGMA user_version=18; COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error}
  }

  if (version < 19) {
    db.exec('BEGIN IMMEDIATE');try{
      db.exec('CREATE TABLE IF NOT EXISTS academy_generation (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL)');
      const kind=db.prepare("SELECT type FROM sqlite_master WHERE name='academy_generation'").get()?.type,cols=db.prepare('PRAGMA table_info(academy_generation)').all();
      if(kind!=='table'||!cols.some(c=>c.name==='id'&&c.type.toUpperCase()==='INTEGER'&&c.pk===1)||!cols.some(c=>c.name==='value'&&c.type.toUpperCase()==='TEXT'&&c.notnull===1))throw Error('Некорректная таблица поколения данных');
      db.prepare('INSERT OR IGNORE INTO academy_generation(id,value) VALUES(1,?)').run(randomUUID());
      const rows=db.prepare('SELECT id,value FROM academy_generation').all();
      if(rows.length!==1||rows[0].id!==1||!UUID.test(rows[0].value))throw Error('Некорректное поколение данных');
      db.exec('PRAGMA user_version=19; COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error}
  }

}
