// Schema migrations run atomically. Never silently downgrade a newer database.
export function migrate(db) {
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
  const version = db.prepare('PRAGMA user_version').get().user_version;
  if (version > 6) throw new Error(`База версии ${version} новее поддерживаемой версии 6`);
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

}
