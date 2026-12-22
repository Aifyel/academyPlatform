package main

import (
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	_ "github.com/ncruces/go-sqlite3/driver"
)

const schemaUserVersion = 19

// Same on-disk SQLite schema as the former Node backend (migrations 1..19),
// so existing academy.db files open unchanged.
var finalSchema = []string{
	`CREATE TABLE IF NOT EXISTS progress (lesson TEXT PRIMARY KEY, completed INTEGER NOT NULL DEFAULT 0, quiz_passed INTEGER NOT NULL DEFAULT 0, updated TEXT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS drafts (exercise TEXT PRIMARY KEY, code TEXT NOT NULL, version INTEGER NOT NULL, updated TEXT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS notes (lesson TEXT PRIMARY KEY, text TEXT NOT NULL, updated TEXT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS bookmarks (lesson TEXT PRIMARY KEY)`,
	`CREATE TABLE IF NOT EXISTS reviews (lesson TEXT PRIMARY KEY, due TEXT NOT NULL, interval_index INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 0)`,
	`CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS exercise_attempts (id INTEGER PRIMARY KEY AUTOINCREMENT, exercise TEXT NOT NULL, code TEXT NOT NULL, mode TEXT NOT NULL, status TEXT NOT NULL, output TEXT NOT NULL, created TEXT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS design_solutions (id TEXT PRIMARY KEY, title TEXT NOT NULL, diagram TEXT NOT NULL, version INTEGER NOT NULL, updated TEXT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS daily_plans (date TEXT PRIMARY KEY, minutes INTEGER NOT NULL, items TEXT NOT NULL, version INTEGER NOT NULL, updated TEXT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS diagnostic_attempts (id TEXT PRIMARY KEY, module TEXT NOT NULL, snapshot TEXT NOT NULL, created TEXT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS exam_sessions (id TEXT PRIMARY KEY, snapshot TEXT NOT NULL, answers TEXT NOT NULL, status TEXT NOT NULL, version INTEGER NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL, deadline TEXT, finished_reason TEXT)`,
	`CREATE TABLE IF NOT EXISTS review_events (id INTEGER PRIMARY KEY AUTOINCREMENT, lesson TEXT NOT NULL, action TEXT NOT NULL, due_before TEXT NOT NULL, interval_before INTEGER NOT NULL, due_after TEXT NOT NULL, interval_after INTEGER NOT NULL, revision INTEGER NOT NULL, created TEXT NOT NULL, UNIQUE(lesson,revision))`,
	`CREATE TABLE IF NOT EXISTS go_projects (id TEXT PRIMARY KEY, title TEXT NOT NULL, files TEXT NOT NULL, version INTEGER NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS project_attempts (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, project_title TEXT NOT NULL, assignment_id TEXT NOT NULL, assignment_title TEXT NOT NULL, files TEXT NOT NULL, status TEXT NOT NULL, message TEXT NOT NULL, output TEXT NOT NULL, created TEXT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS sql_attempts (id TEXT PRIMARY KEY, assignment_id TEXT NOT NULL, assignment_title TEXT NOT NULL, query TEXT NOT NULL, status TEXT NOT NULL, message TEXT NOT NULL, created TEXT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS sql_assignment_drafts (assignment_id TEXT PRIMARY KEY, query TEXT NOT NULL, version INTEGER NOT NULL, updated TEXT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS practice_completions (id TEXT PRIMARY KEY, kind TEXT NOT NULL, assignment_id TEXT NOT NULL, assignment_title TEXT NOT NULL, attempt_id TEXT NOT NULL, completed TEXT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS design_case_drafts (case_id TEXT PRIMARY KEY, case_snapshot TEXT NOT NULL, content TEXT NOT NULL, version INTEGER NOT NULL, updated TEXT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS design_case_attempts (id TEXT PRIMARY KEY, case_id TEXT NOT NULL, case_snapshot TEXT NOT NULL, content TEXT NOT NULL, design_title TEXT NOT NULL, diagram TEXT NOT NULL, draft_version INTEGER NOT NULL, created TEXT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS flashcards (id TEXT PRIMARY KEY, front TEXT NOT NULL, back TEXT NOT NULL, lesson TEXT, due TEXT NOT NULL, interval_index INTEGER NOT NULL, version INTEGER NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS flashcard_events (id TEXT PRIMARY KEY, card_id TEXT NOT NULL, front TEXT NOT NULL, action TEXT NOT NULL, due_before TEXT NOT NULL, due_after TEXT NOT NULL, interval_before INTEGER NOT NULL, interval_after INTEGER NOT NULL, card_version INTEGER NOT NULL, created TEXT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS project_attempt_modules (attempt_id TEXT PRIMARY KEY, proxy TEXT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS go_project_modules (project_id TEXT PRIMARY KEY, proxy TEXT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS lesson_quiz_passes (lesson TEXT PRIMARY KEY, revision INTEGER NOT NULL, passed_at TEXT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS lesson_quiz_attempts (id TEXT PRIMARY KEY, lesson TEXT NOT NULL, snapshot TEXT NOT NULL, bytes INTEGER NOT NULL, created TEXT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS academy_generation (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL)`,
}

func openStore(dbPath string, dataDir string) (*sql.DB, error) {
	existed := dbPath != ":memory:"
	if existed {
		if _, err := os.Stat(dbPath); err != nil {
			existed = false
		}
	}
	dsn := dbPath
	if dbPath != ":memory:" {
		dsn = "file:" + dbPath + "?_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)&_pragma=synchronous(NORMAL)"
		if err := os.MkdirAll(filepath.Dir(dbPath), 0o755); err != nil {
			return nil, err
		}
	}
	db, err := sql.Open("sqlite3", dsn)
	if err != nil {
		return nil, err
	}
	// A small pool lets reads (state/catalog-adjacent queries, concurrent
	// API calls) proceed in parallel under WAL; writers still serialize
	// inside SQLite, softened by busy_timeout above. The persistent-PG
	// lease intentionally uses its own dedicated DB handle.
	db.SetMaxOpenConns(4)
	db.SetMaxIdleConns(4)
	var version int
	if err := db.QueryRow(`PRAGMA user_version`).Scan(&version); err != nil {
		db.Close()
		return nil, err
	}
	if version > schemaUserVersion {
		db.Close()
		return nil, fmt.Errorf("База версии %d новее поддерживаемой версии %d", version, schemaUserVersion)
	}
	if existed && version < schemaUserVersion && version > 0 {
		_ = safetyBackup(db, dataDir, "migration")
	}
	if _, err := db.Exec(`PRAGMA journal_mode=WAL`); err != nil {
		db.Close()
		return nil, err
	}
	if err := migrate(db, version); err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}

func safetyBackup(db *sql.DB, dataDir, kind string) error {
	if dataDir == "" {
		dataDir = filepath.Dir(":memory:")
	}
	dir := filepath.Join(dataDir, "backups")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	name := fmt.Sprintf("%s-%s.db", kind, time.Now().UTC().Format("20060102-150405"))
	target := filepath.Join(dir, name)
	escaped := strings.ReplaceAll(target, "'", "''")
	_, err := db.Exec(fmt.Sprintf("VACUUM INTO '%s'", escaped))
	return err
}

func tableColumns(db *sql.DB, table string) (map[string]bool, error) {
	rows, err := db.Query(fmt.Sprintf("PRAGMA table_info(%s)", table))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	cols := map[string]bool{}
	for rows.Next() {
		var cid int
		var name, typ string
		var notnull, pk int
		var dflt any
		if err := rows.Scan(&cid, &name, &typ, &notnull, &dflt, &pk); err != nil {
			return nil, err
		}
		cols[name] = true
	}
	return cols, rows.Err()
}

func migrate(db *sql.DB, fromVersion int) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, stmt := range finalSchema {
		if _, err := tx.Exec(stmt); err != nil {
			return err
		}
	}
	// Columns added by later migrations to pre-existing tables.
	if cols, err := tableColumnsQ(tx, "reviews"); err == nil && !cols["revision"] {
		if _, err := tx.Exec(`ALTER TABLE reviews ADD COLUMN revision INTEGER NOT NULL DEFAULT 0`); err != nil {
			return err
		}
	}
	if cols, err := tableColumnsQ(tx, "exam_sessions"); err == nil {
		if !cols["deadline"] {
			if _, err := tx.Exec(`ALTER TABLE exam_sessions ADD COLUMN deadline TEXT`); err != nil {
				return err
			}
		}
		if !cols["finished_reason"] {
			if _, err := tx.Exec(`ALTER TABLE exam_sessions ADD COLUMN finished_reason TEXT`); err != nil {
				return err
			}
		}
	}
	if _, err := tx.Exec(`UPDATE exam_sessions SET finished_reason='submitted' WHERE status='completed' AND finished_reason IS NULL`); err != nil {
		return err
	}
	if fromVersion < 12 {
		if err := derivePracticeCompletions(tx); err != nil {
			return err
		}
	}
	if _, err := tx.Exec(`INSERT OR IGNORE INTO academy_generation(id,value) VALUES(1,?)`, newUUID()); err != nil {
		return err
	}
	var generation string
	var gid int
	if err := tx.QueryRow(`SELECT id,value FROM academy_generation`).Scan(&gid, &generation); err != nil {
		return err
	}
	if gid != 1 || !validUUID(generation) {
		return fmt.Errorf("Некорректное поколение данных")
	}
	if _, err := tx.Exec(fmt.Sprintf("PRAGMA user_version=%d", schemaUserVersion)); err != nil {
		return err
	}
	return tx.Commit()
}

// SQLite through database/sql: tx is the *sql.Tx from migrate's caller path;
// tableColumns accepts it via the querier interface below.
type stmtQuerier interface {
	Query(query string, args ...any) (*sql.Rows, error)
}

func tableColumnsQ(q stmtQuerier, table string) (map[string]bool, error) {
	rows, err := q.Query(fmt.Sprintf("PRAGMA table_info(%s)", table))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	cols := map[string]bool{}
	for rows.Next() {
		var cid int
		var name, typ string
		var notnull, pk int
		var dflt any
		if err := rows.Scan(&cid, &name, &typ, &notnull, &dflt, &pk); err != nil {
			return nil, err
		}
		cols[name] = true
	}
	return cols, rows.Err()
}

type execer interface {
	Exec(query string, args ...any) (sql.Result, error)
	Query(query string, args ...any) (*sql.Rows, error)
}

func derivePracticeCompletions(db execer) error {
	type attempt struct {
		id, kind, assignmentID, assignmentTitle, status, created string
	}
	var attempts []attempt
	rows, err := db.Query(`SELECT id,assignment_id,assignment_title,status,created FROM project_attempts`)
	if err == nil {
		for rows.Next() {
			var a attempt
			a.kind = "project"
			if err := rows.Scan(&a.id, &a.assignmentID, &a.assignmentTitle, &a.status, &a.created); err == nil {
				attempts = append(attempts, a)
			}
		}
		rows.Close()
	}
	rows, err = db.Query(`SELECT id,assignment_id,assignment_title,status,created FROM sql_attempts`)
	if err == nil {
		for rows.Next() {
			var a attempt
			a.kind = "sql"
			if err := rows.Scan(&a.id, &a.assignmentID, &a.assignmentTitle, &a.status, &a.created); err == nil {
				attempts = append(attempts, a)
			}
		}
		rows.Close()
	}
	type completion struct {
		id, kind, assignmentID, assignmentTitle, attemptID, completed string
	}
	var comps []completion
	seen := map[string]bool{}
	sort.Slice(attempts, func(i, j int) bool {
		if attempts[i].created != attempts[j].created {
			return attempts[i].created < attempts[j].created
		}
		return attempts[i].id < attempts[j].id
	})
	for _, a := range attempts {
		if a.status != "Accepted" || !validUUID(a.id) || !lessonIDRe.MatchString(a.assignmentID) {
			continue
		}
		maxTitle := 20000
		if a.kind == "sql" {
			maxTitle = 100
		}
		if trim(a.assignmentTitle) == "" || len(a.assignmentTitle) > maxTitle {
			continue
		}
		id := a.kind + ":" + a.assignmentID
		if seen[id] {
			continue
		}
		seen[id] = true
		comps = append(comps, completion{id, a.kind, a.assignmentID, a.assignmentTitle, a.id, a.created})
	}
	for _, c := range comps {
		if _, err := db.Exec(`INSERT OR IGNORE INTO practice_completions(id,kind,assignment_id,assignment_title,attempt_id,completed) VALUES(?,?,?,?,?,?)`,
			c.id, c.kind, c.assignmentID, c.assignmentTitle, c.attemptID, c.completed); err != nil {
			return err
		}
	}
	return nil
}
