package main

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

type postgresManager struct {
	dataDir string

	labJournal       *pgJournal
	labMu            sync.Mutex
	labCurrent       *labSession
	labBusy          bool
	labClosed        bool
	labActiveQueries int

	snapshotsDir string
	snapMu       sync.Mutex

	persistentDir     string
	persMu            sync.Mutex
	persActive        *persistentSession
	persBusy          bool
	persClosed        bool
	persActiveQueries int
	persLeaseDB       *sql.DB
	persLeaseTx       *sql.Tx

	checkerMu      sync.Mutex
	checkerBusy    bool
	checkerClosed  bool
	checkerPending *labSession
	checkerCancel  context.CancelFunc
}

func newPostgresManager(dataDir string) *postgresManager {
	m := &postgresManager{dataDir: dataDir}
	if dataDir != "" {
		m.labJournal = newPGJournal(filepath.Join(dataDir, "postgres-lab"))
		m.snapshotsDir = filepath.Join(dataDir, "postgres-snapshots")
		m.persistentDir = filepath.Join(dataDir, "persistent-postgres")
	} else {
		m.labJournal = newPGJournal("")
	}
	return m
}

func (m *postgresManager) Close() {
	m.checkerMu.Lock()
	m.checkerClosed = true
	cancel := m.checkerCancel
	busy := m.checkerBusy
	pending := m.checkerPending
	m.checkerMu.Unlock()
	if cancel != nil {
		cancel()
	}
	for busy {
		time.Sleep(20 * time.Millisecond)
		m.checkerMu.Lock()
		busy = m.checkerBusy
		m.checkerMu.Unlock()
	}
	if pending != nil {
		_ = m.labRemoveSession(context.Background(), pending)
		m.checkerMu.Lock()
		m.checkerPending = nil
		m.checkerMu.Unlock()
	}
	m.labClose()
	m.persClose()
}

func (m *postgresManager) autoConnect(allowCreate bool) {
	ctx := context.Background()
	st := m.persStatus()
	if st.status != 200 || st.body["ok"] != true {
		return
	}
	if st.body["exists"] == true {
		if r := m.persResume(ctx, false); r.status != 200 {
			fmt.Fprintln(os.Stderr, "Автоматическое подключение постоянной PostgreSQL не удалось:", pgResultErr(r))
		}
	} else if allowCreate {
		if r := m.persStart(ctx, true); r.status != 200 {
			fmt.Fprintln(os.Stderr, "Автоматическое создание постоянной PostgreSQL не удалось:", pgResultErr(r))
		}
	}
}

func pgResultErr(r pgResult) any {
	if r.body != nil {
		if e, ok := r.body["error"]; ok {
			return e
		}
	}
	return r.status
}

// ---- raw binary restore endpoints ----

func (m *postgresManager) handleRestore(w http.ResponseWriter, r *http.Request, p string) {
	if r.Header.Get("X-Academy-Development-Proxy") != "" {
		writeJSON(w, 403, map[string]any{"error": "Лаборатория доступна только в локальной собранной версии."})
		return
	}
	if r.Header.Get("Origin") == "" || !loopbackPortRe.MatchString(r.Host) || r.Header.Get("Origin") != "http://"+r.Host {
		writeJSON(w, 403, map[string]any{"error": "Лаборатория доступна только через локальный адрес приложения."})
		return
	}
	if r.Header.Get("Content-Type") != "application/octet-stream" {
		writeJSON(w, 415, map[string]any{"error": "Ожидается двоичный архив PostgreSQL."})
		return
	}
	if r.Header.Get("X-Academy-Confirm") != "yes" {
		writeJSON(w, 400, map[string]any{"error": "Подтвердите восстановление."})
		return
	}
	archive, err := io.ReadAll(io.LimitReader(r.Body, maxPostgresArchiveBytes+1))
	if err != nil || len(archive) > maxPostgresArchiveBytes {
		writeJSON(w, 413, map[string]any{"error": "Архив превышает 16 МиБ."})
		return
	}
	var result pgResult
	if p == "/api/persistent-postgres/restore" {
		result = m.persRestore(r.Context(), r.Header.Get("X-Academy-Session"), archive, true)
	} else {
		result = m.labRestore(r.Context(), r.Header.Get("X-Academy-Session"), archive, true)
	}
	writeJSON(w, result.status, result.body)
}

// ---- snapshots ----

const maxSnapshots = 20
const maxSnapshotTotalBytes = 128 * 1024 * 1024

type snapshotError struct {
	status int
	msg    string
}

func (e *snapshotError) Error() string { return e.msg }

func snapErr(status int, msg string) *snapshotError { return &snapshotError{status: status, msg: msg} }

func (m *postgresManager) snapEnsure() error {
	if m.snapshotsDir == "" {
		return snapErr(503, "Локальная библиотека снимков недоступна.")
	}
	if err := os.MkdirAll(m.snapshotsDir, 0o700); err != nil {
		return snapErr(503, "Каталог снимков недоступен или является ссылкой.")
	}
	st, err := os.Lstat(m.snapshotsDir)
	if err != nil || !st.IsDir() || st.Mode()&os.ModeSymlink != 0 {
		return snapErr(503, "Каталог снимков недоступен или является ссылкой.")
	}
	return nil
}

func (m *postgresManager) snapWithWriteLock(fn func() error) error {
	if err := m.snapEnsure(); err != nil {
		return err
	}
	lock := filepath.Join(m.snapshotsDir, ".write-lock")
	if err := os.Mkdir(lock, 0o700); err != nil {
		if os.IsExist(err) {
			return snapErr(409, "Библиотека снимков занята или осталась блокировка после сбоя. См. README перед удалением блокировки.")
		}
		return err
	}
	defer os.RemoveAll(lock)
	return fn()
}

func (m *postgresManager) snapEntries() ([]map[string]any, error) {
	if err := m.snapEnsure(); err != nil {
		return nil, err
	}
	names, err := os.ReadDir(m.snapshotsDir)
	if err != nil {
		return nil, err
	}
	values := []map[string]any{}
	for _, e := range names {
		name := e.Name()
		if !strings.HasSuffix(name, ".dump") {
			continue
		}
		id := strings.TrimSuffix(name, ".dump")
		if !validUUID(id) {
			continue
		}
		st, err := os.Lstat(filepath.Join(m.snapshotsDir, name))
		if err != nil {
			if os.IsNotExist(err) {
				continue
			}
			return nil, err
		}
		validFile := st.Mode().IsRegular() && st.Mode()&os.ModeSymlink == 0 && st.Size() >= 5 && st.Size() <= maxPostgresArchiveBytes
		values = append(values, map[string]any{
			"id": id, "created": isoFormat(st.ModTime()), "size": st.Size(), "validFile": validFile,
		})
	}
	sort.Slice(values, func(i, j int) bool {
		ci, _ := values[i]["created"].(string)
		cj, _ := values[j]["created"].(string)
		if ci != cj {
			return ci > cj
		}
		return values[i]["id"].(string) < values[j]["id"].(string)
	})
	return values, nil
}

func (m *postgresManager) snapList() ([]map[string]any, error) {
	m.snapMu.Lock()
	defer m.snapMu.Unlock()
	return m.snapEntries()
}

func (m *postgresManager) snapSave(archive []byte) (map[string]any, error) {
	m.snapMu.Lock()
	defer m.snapMu.Unlock()
	var saved map[string]any
	err := m.snapWithWriteLock(func() error {
		if !isPostgresArchive(archive) || len(archive) > maxPostgresArchiveBytes {
			return snapErr(400, "Недопустимый архив PostgreSQL.")
		}
		list, err := m.snapEntries()
		if err != nil {
			return err
		}
		total := int64(0)
		for _, e := range list {
			total += e["size"].(int64)
		}
		if len(list) >= maxSnapshots || total+int64(len(archive)) > maxSnapshotTotalBytes {
			return snapErr(409, "Достигнут предел библиотеки снимков. Выгрузите и удалите ненужные копии.")
		}
		id := newUUID()
		target := filepath.Join(m.snapshotsDir, id+".dump")
		temp := filepath.Join(m.snapshotsDir, "."+id+".part")
		f, err := os.OpenFile(temp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if err != nil {
			return err
		}
		if _, err := f.Write(archive); err != nil {
			f.Close()
			os.Remove(temp)
			return err
		}
		if err := f.Sync(); err != nil {
			f.Close()
			os.Remove(temp)
			return err
		}
		if err := f.Close(); err != nil {
			os.Remove(temp)
			return err
		}
		if err := os.Link(temp, target); err != nil {
			os.Remove(temp)
			return err
		}
		os.Remove(temp)
		st, err := os.Lstat(target)
		if err != nil {
			return err
		}
		saved = map[string]any{"id": id, "created": isoFormat(st.ModTime()), "size": st.Size(), "validFile": true}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return saved, nil
}

func (m *postgresManager) snapRead(id string) ([]byte, error) {
	m.snapMu.Lock()
	defer m.snapMu.Unlock()
	if err := m.snapEnsure(); err != nil {
		return nil, err
	}
	if !validUUID(id) {
		return nil, snapErr(400, "Некорректный идентификатор снимка.")
	}
	target := filepath.Join(m.snapshotsDir, id+".dump")
	before, err := os.Lstat(target)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, snapErr(404, "Снимок не найден.")
		}
		return nil, err
	}
	if before.Mode()&os.ModeSymlink != 0 {
		return nil, snapErr(400, "Снимок не может быть ссылкой.")
	}
	if !before.Mode().IsRegular() || before.Size() < 5 || before.Size() > maxPostgresArchiveBytes {
		return nil, snapErr(400, "Снимок повреждён или имеет недопустимый размер.")
	}
	f, err := os.Open(target)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || info.Size() != before.Size() {
		return nil, snapErr(409, "Снимок изменился во время чтения.")
	}
	data, err := io.ReadAll(io.LimitReader(f, info.Size()+1))
	if err != nil {
		return nil, err
	}
	after, err := f.Stat()
	if err != nil || int64(len(data)) != info.Size() || after.Size() != info.Size() || !after.ModTime().Equal(info.ModTime()) {
		return nil, snapErr(409, "Снимок изменился во время чтения.")
	}
	if !isPostgresArchive(data) {
		return nil, snapErr(400, "Снимок повреждён или не является архивом PostgreSQL.")
	}
	return data, nil
}

func (m *postgresManager) snapDelete(id string) error {
	m.snapMu.Lock()
	defer m.snapMu.Unlock()
	return m.snapWithWriteLock(func() error {
		if err := m.snapEnsure(); err != nil {
			return err
		}
		if !validUUID(id) {
			return snapErr(400, "Некорректный идентификатор снимка.")
		}
		target := filepath.Join(m.snapshotsDir, id+".dump")
		st, err := os.Lstat(target)
		if err != nil {
			if os.IsNotExist(err) {
				return snapErr(404, "Снимок не найден.")
			}
			return err
		}
		if !st.Mode().IsRegular() && st.Mode()&os.ModeSymlink == 0 {
			return snapErr(400, "Нельзя удалить объект этого типа.")
		}
		return os.Remove(target)
	})
}

// ---- SQL assignment checker ----

var validSQLQueryRe = regexp.MustCompile(`(?i)^\s*(SELECT|WITH)\b`)

func validSQLQueryText(q string) bool {
	return trim(q) != "" && len(q) <= 10000 && isWellFormed(q) && validSQLQueryRe.MatchString(q)
}

type checkerFailure struct {
	kind string // unavailable|cancelled|timedOut|cleanupPending|other
	msg  string
	code string
}

func numericString(n pgtype.Numeric) string {
	if n.NaN {
		return "NaN"
	}
	switch n.InfinityModifier {
	case pgtype.Infinity:
		return "Infinity"
	case pgtype.NegativeInfinity:
		return "-Infinity"
	}
	b, err := n.MarshalJSON()
	if err == nil {
		return string(b)
	}
	if n.Int != nil {
		return n.Int.String()
	}
	return "0"
}

func canonicalValue(v any, depth int) (any, error) {
	if depth > 12 {
		return nil, fmt.Errorf("Слишком сложный результат")
	}
	if v == nil {
		return []any{"null"}, nil
	}
	switch x := v.(type) {
	case bool:
		return []any{"boolean", x}, nil
	case int64:
		return []any{"number", strconv.FormatInt(x, 10)}, nil
	case int32:
		return []any{"number", strconv.FormatInt(int64(x), 10)}, nil
	case int16:
		return []any{"number", strconv.FormatInt(int64(x), 10)}, nil
	case int:
		return []any{"number", strconv.Itoa(x)}, nil
	case uint64:
		return []any{"number", strconv.FormatUint(x, 10)}, nil
	case float64:
		if math.IsNaN(x) {
			return []any{"number", "NaN"}, nil
		}
		if math.IsInf(x, 1) {
			return []any{"number", "Infinity"}, nil
		}
		if math.IsInf(x, -1) {
			return []any{"number", "-Infinity"}, nil
		}
		return []any{"number", strconv.FormatFloat(x, 'g', -1, 64)}, nil
	case float32:
		return canonicalValue(float64(x), depth)
	case string:
		if utf16Len(x) > 4096 {
			return nil, fmt.Errorf("Слишком большое значение")
		}
		return []any{"string", x}, nil
	case []byte:
		if len(x) > 4096 {
			return nil, fmt.Errorf("Слишком большое значение")
		}
		return []any{"bytes", base64.StdEncoding.EncodeToString(x)}, nil
	case time.Time:
		if x.IsZero() {
			return []any{"date", "Invalid Date"}, nil
		}
		return []any{"date", isoFormat(x)}, nil
	case pgtype.Numeric:
		s := numericString(x)
		if utf16Len(s) > 4096 {
			return nil, fmt.Errorf("Слишком большое значение")
		}
		return []any{"string", s}, nil
	}
	rv := reflect.ValueOf(v)
	switch rv.Kind() {
	case reflect.Slice, reflect.Array:
		if rv.Len() > 200 {
			return nil, fmt.Errorf("Слишком большой массив")
		}
		out := []any{}
		for i := 0; i < rv.Len(); i++ {
			c, err := canonicalValue(rv.Index(i).Interface(), depth+1)
			if err != nil {
				return nil, err
			}
			out = append(out, c)
		}
		return []any{"array", out}, nil
	case reflect.Map:
		if rv.Len() > 100 {
			return nil, fmt.Errorf("Слишком много ключей")
		}
		keys := []string{}
		byKey := map[string]any{}
		iter := rv.MapRange()
		for iter.Next() {
			k := fmt.Sprint(iter.Key().Interface())
			keys = append(keys, k)
			byKey[k] = iter.Value().Interface()
		}
		sort.Strings(keys)
		pairs := []any{}
		for _, k := range keys {
			c, err := canonicalValue(byKey[k], depth+1)
			if err != nil {
				return nil, err
			}
			pairs = append(pairs, []any{k, c})
		}
		return []any{"object", pairs}, nil
	}
	if st, ok := v.(fmt.Stringer); ok {
		s := st.String()
		if utf16Len(s) > 4096 {
			return nil, fmt.Errorf("Слишком большое значение")
		}
		return []any{"string", s}, nil
	}
	return nil, fmt.Errorf("Неподдерживаемое значение")
}

func utf16Len(s string) int {
	n := 0
	for _, r := range s {
		n++
		if r > 0xFFFF {
			n++
		}
	}
	return n
}

func (m *postgresManager) checkerCleanupPending(ctx context.Context) bool {
	m.checkerMu.Lock()
	pending := m.checkerPending
	m.checkerMu.Unlock()
	if pending == nil {
		return true
	}
	if !m.labRemoveSession(ctx, pending) {
		return false
	}
	m.checkerMu.Lock()
	if m.checkerPending == pending {
		m.checkerPending = nil
	}
	m.checkerMu.Unlock()
	return true
}

func (m *postgresManager) ephemeralStart(ctx context.Context) (*labSession, *checkerFailure) {
	m.labMu.Lock()
	if m.labCurrent != nil || m.labBusy {
		m.labMu.Unlock()
		return nil, &checkerFailure{kind: "unavailable", msg: "Лаборатория занята."}
	}
	m.labMu.Unlock()
	if !m.labJournalAcquire() {
		return nil, &checkerFailure{kind: "unavailable", msg: "Лаборатория занята другим экземпляром или блокировка недоступна."}
	}
	releaseOnFail := true
	defer func() {
		if releaseOnFail {
			m.labJournalRelease()
		}
	}()
	if m.labJournal != nil && m.labJournal.available {
		record, invalid := m.labJournal.read()
		if invalid || record != nil {
			return nil, &checkerFailure{kind: "unavailable", msg: "Сначала проверьте и очистите незавершённую базу."}
		}
	}
	ready := pgPreflightDocker(ctx)
	if !ready.available {
		return nil, &checkerFailure{kind: "unavailable", msg: ready.message}
	}
	s := &labSession{
		host:     ready.host,
		name:     "academy-pg-" + randHex(12),
		token:    "pgdocker-" + newUUID(),
		password: randHex(24),
	}
	if m.labJournal != nil && m.labJournal.available {
		if err := m.labJournal.start(s.host, s.name); err != nil {
			s.cleanupPending = true
			m.checkerMu.Lock()
			m.checkerPending = s
			m.checkerMu.Unlock()
			return nil, &checkerFailure{kind: "cleanupPending", msg: "Не удалось сохранить ID контейнера в журнале."}
		}
	}
	args := []string{"run", "-d", "--name", s.name,
		"--label", "academy.component=postgres-lab",
		"--label", "academy.session=" + s.name,
		"--pull=never", "--restart=no",
		"--memory=512m", "--memory-swap=512m", "--cpus=1", "--pids-limit=128",
		"--publish", "127.0.0.1::5432",
		"--tmpfs", "/var/lib/postgresql/data:rw,nosuid,nodev,size=256m",
		"--env", "POSTGRES_USER=academy",
		"--env", "POSTGRES_DB=academy",
		"--env", "POSTGRES_PASSWORD=" + s.password,
		pgImage}
	started := dockerText(ctx, s.host, args, 30*time.Second, 2000)
	ids := []string{}
	for _, line := range strings.Split(strings.ReplaceAll(started.output, "\r\n", "\n"), "\n") {
		line = trim(line)
		if pgContainerIDRe.MatchString(line) {
			ids = append(ids, line)
		}
	}
	if len(ids) == 1 && !started.truncated {
		s.containerID = ids[0]
	}
	if s.containerID != "" && m.labJournal != nil && m.labJournal.available {
		if err := m.labJournal.bindContainer(s.host, s.name, s.containerID); err != nil {
			s.cleanupPending = true
			m.checkerMu.Lock()
			m.checkerPending = s
			m.checkerMu.Unlock()
			releaseOnFail = false
			return nil, &checkerFailure{kind: "cleanupPending", msg: "Не удалось сохранить ID контейнера в журнале."}
		}
	}
	if !cmdGood(started) || ctx.Err() != nil {
		if m.labRemoveSession(ctx, s) {
			return nil, &checkerFailure{kind: "unavailable", msg: "Контейнер не запущен или запуск отменён."}
		}
		releaseOnFail = false
		m.checkerMu.Lock()
		m.checkerPending = s
		m.checkerMu.Unlock()
		return nil, &checkerFailure{kind: "cleanupPending", msg: "Не удалось подтвердить удаление контейнера."}
	}
	if s.containerID == "" {
		s.cleanupPending = true
		m.checkerMu.Lock()
		m.checkerPending = s
		m.checkerMu.Unlock()
		releaseOnFail = false
		return nil, &checkerFailure{kind: "cleanupPending", msg: "Docker не вернул однозначный ID контейнера."}
	}
	ownership := dockerText(ctx, s.host, []string{"inspect", "--format", `{{.Id}} {{index .Config.Labels "academy.component"}} {{index .Config.Labels "academy.session"}}`, s.containerID}, 5*time.Second, 1000)
	owned := pgLabOwnedRe.FindStringSubmatch(trim(ownership.output))
	if !cmdGood(ownership) || owned == nil || owned[1] != s.containerID || owned[2] != s.name {
		s.cleanupPending = true
		m.checkerMu.Lock()
		m.checkerPending = s
		m.checkerMu.Unlock()
		releaseOnFail = false
		return nil, &checkerFailure{kind: "cleanupPending", msg: "Не подтверждена принадлежность контейнера."}
	}
	deadline := time.Now().Add(90 * time.Second)
	port := 0
	for time.Now().Before(deadline) && ctx.Err() == nil {
		check := dockerText(ctx, s.host, []string{"exec", s.containerID, "pg_isready", "-U", "academy", "-d", "academy"}, 5*time.Second, 1000)
		if cmdGood(check) {
			mapping := dockerText(ctx, s.host, []string{"port", s.containerID, "5432/tcp"}, 5*time.Second, 1000)
			if mm := pgPortRe.FindStringSubmatch(mapping.output); cmdGood(mapping) && mm != nil {
				if n, err := strconv.Atoi(mm[1]); err == nil && n > 0 && n <= 65535 {
					port = n
					break
				}
			}
		}
		select {
		case <-ctx.Done():
		case <-time.After(500 * time.Millisecond):
		}
	}
	if port == 0 || ctx.Err() != nil {
		if m.labRemoveSession(ctx, s) {
			releaseOnFail = false
			return nil, &checkerFailure{kind: "unavailable", msg: "PostgreSQL не готов или запуск отменён; контейнер удалён."}
		}
		releaseOnFail = false
		m.checkerMu.Lock()
		m.checkerPending = s
		m.checkerMu.Unlock()
		return nil, &checkerFailure{kind: "cleanupPending", msg: "Не удалось подтвердить удаление контейнера."}
	}
	s.port = port
	// Keep the journal lease until cleanup of this ephemeral session:
	// labRemoveSession releases it. Mark pending so Close can clean up.
	m.checkerMu.Lock()
	m.checkerPending = s
	m.checkerMu.Unlock()
	releaseOnFail = false
	return s, nil
}

func (m *postgresManager) ephemeralExecute(ctx context.Context, setup, query string) ([]string, []string, *checkerFailure) {
	if ctx.Err() != nil {
		return nil, nil, &checkerFailure{kind: "cancelled", msg: "Проверка отменена."}
	}
	s, fail := m.ephemeralStart(ctx)
	if fail != nil {
		return nil, nil, fail
	}
	// cleanup runs in all paths; failure becomes cleanupPending.
	cleanup := func() *checkerFailure {
		if !m.labRemoveSession(ctx, s) {
			m.checkerMu.Lock()
			m.checkerPending = s
			m.checkerMu.Unlock()
			return &checkerFailure{kind: "cleanupPending", msg: "Не удалось удалить контейнер."}
		}
		m.checkerMu.Lock()
		if m.checkerPending == s {
			m.checkerPending = nil
		}
		m.checkerMu.Unlock()
		return nil
	}

	cols, rowsEnc, cfail := m.ephemeralCollect(ctx, s, setup, query)
	if cf := cleanup(); cf != nil {
		return nil, nil, cf
	}
	return cols, rowsEnc, cfail
}

func (m *postgresManager) ephemeralCollect(ctx context.Context, s *labSession, setup, query string) ([]string, []string, *checkerFailure) {
	qctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()

	cfg, err := pgx.ParseConfig(fmt.Sprintf("host=127.0.0.1 port=%d user=academy password=%s dbname=academy", s.port, s.password))
	if err != nil {
		return nil, nil, &checkerFailure{kind: "other", msg: err.Error()}
	}
	cfg.ConnectTimeout = 5 * time.Second
	cfg.DefaultQueryExecMode = pgx.QueryExecModeSimpleProtocol
	conn, err := pgx.ConnectConfig(qctx, cfg)
	if err != nil {
		if ctx.Err() != nil {
			return nil, nil, &checkerFailure{kind: "cancelled", msg: "Проверка отменена."}
		}
		if qctx.Err() == context.DeadlineExceeded {
			return nil, nil, &checkerFailure{kind: "timedOut", msg: "Превышено время SQL."}
		}
		return nil, nil, &checkerFailure{kind: "other", msg: err.Error()}
	}
	defer conn.Close(context.Background())

	if _, err := conn.Exec(qctx, "SET statement_timeout = 15000"); err != nil {
		return nil, nil, m.checkerErrFrom(ctx, qctx, err)
	}
	if _, err := conn.Exec(qctx, "SET lock_timeout = 5000"); err != nil {
		return nil, nil, m.checkerErrFrom(ctx, qctx, err)
	}
	if _, err := conn.Exec(qctx, setup); err != nil {
		return nil, nil, m.checkerErrFrom(ctx, qctx, err)
	}
	if _, err := conn.Exec(qctx, "BEGIN READ ONLY"); err != nil {
		return nil, nil, m.checkerErrFrom(ctx, qctx, err)
	}

	rows, err := conn.Query(qctx, query)
	if err != nil {
		return nil, nil, m.checkerErrFrom(ctx, qctx, err)
	}
	defer rows.Close()

	bytesUsed := 0
	count := 0
	encoded := []string{}
	limitErr := "Результат превышает ограничения."
	for rows.Next() {
		fds := rows.FieldDescriptions()
		if len(fds) > 50 {
			return nil, nil, &checkerFailure{kind: "other", msg: limitErr}
		}
		vals, err := rows.Values()
		if err != nil {
			return nil, nil, m.checkerErrFrom(ctx, qctx, err)
		}
		count++
		if count > 200 {
			return nil, nil, &checkerFailure{kind: "other", msg: limitErr}
		}
		cells := []any{}
		for _, v := range vals {
			c, err := canonicalValue(v, 0)
			if err != nil {
				return nil, nil, &checkerFailure{kind: "other", msg: err.Error()}
			}
			cells = append(cells, c)
		}
		enc := marshalJSON(cells)
		bytesUsed += len(enc)
		if bytesUsed > 256*1024 {
			return nil, nil, &checkerFailure{kind: "other", msg: limitErr}
		}
		encoded = append(encoded, enc)
	}
	if err := rows.Err(); err != nil {
		return nil, nil, m.checkerErrFrom(ctx, qctx, err)
	}
	tag := rows.CommandTag().String()
	word := ""
	if f := strings.Fields(tag); len(f) > 0 {
		word = f[0]
	}
	cols := []string{}
	for _, fd := range rows.FieldDescriptions() {
		cols = append(cols, fd.Name)
	}
	if word != "SELECT" || len(cols) > 50 {
		return nil, nil, &checkerFailure{kind: "other", msg: "Ожидается один SELECT с допустимым числом столбцов."}
	}
	if len(marshalJSON(cols))+bytesUsed > 256*1024 {
		return nil, nil, &checkerFailure{kind: "other", msg: limitErr}
	}
	return cols, encoded, nil
}

func (m *postgresManager) checkerErrFrom(ctx, qctx context.Context, err error) *checkerFailure {
	if ctx.Err() != nil {
		return &checkerFailure{kind: "cancelled", msg: "Проверка отменена."}
	}
	if qctx.Err() == context.DeadlineExceeded {
		return &checkerFailure{kind: "timedOut", msg: "Превышено время SQL."}
	}
	code := pgErrCode(err)
	msg := err.Error()
	var pe interface{ PGMessage() string }
	_ = pe
	return &checkerFailure{kind: "other", msg: msg, code: code}
}

func (m *postgresManager) checkSQLAssignment(task map[string]any, query string, ctx context.Context) map[string]any {
	if !validSQLQueryText(query) {
		return map[string]any{"status": "Query Error", "message": "Введите один SELECT или WITH длиной до 10 000 символов."}
	}
	m.checkerMu.Lock()
	if m.checkerClosed || m.checkerBusy {
		m.checkerMu.Unlock()
		return map[string]any{"status": "Runner Unavailable", "message": "Другая SQL-проверка выполняется или завершается."}
	}
	if ctx.Err() != nil {
		m.checkerMu.Unlock()
		return map[string]any{"status": "Runner Unavailable", "message": "Проверка отменена."}
	}
	m.checkerBusy = true
	opCtx, cancel := context.WithTimeout(ctx, 180*time.Second)
	m.checkerCancel = cancel
	m.checkerMu.Unlock()
	defer func() {
		cancel()
		m.checkerMu.Lock()
		m.checkerBusy = false
		m.checkerCancel = nil
		m.checkerMu.Unlock()
	}()

	throwKind := ""
	throwMsg := ""
	result := map[string]any{"status": "Internal Error", "message": "Не удалось проверить SQL-задание."}
	casesRaw, _ := task["cases"].([]any)
	ordered, _ := task["ordered"].(bool)
	checkColumns, _ := task["checkColumns"].(bool)

	func() {
		defer func() { _ = recover() }()
		if !m.checkerCleanupPending(opCtx) {
			result = map[string]any{"status": "Runner Unavailable", "message": "Не удалось удалить контейнер предыдущей SQL-проверки. Проверьте Docker Desktop; следующая попытка повторит очистку.", "cleanupPending": true}
			return
		}
		for i, caseRaw := range casesRaw {
			cm, _ := caseRaw.(map[string]any)
			setup, _ := cm["setup"].(string)
			expectedQuery, _ := cm["expected"].(string)

			expCols, expRows, ef := m.ephemeralExecute(opCtx, setup, expectedQuery)
			if ef != nil {
				switch ef.kind {
				case "unavailable", "cancelled", "timedOut", "cleanupPending":
					throwKind = ef.kind
					throwMsg = ef.msg
				default:
					result = map[string]any{"status": "Internal Error", "message": "Эталон SQL-задания не выполнился или превысил лимиты."}
				}
				return
			}
			actCols, actRows, af := m.ephemeralExecute(opCtx, setup, query)
			if af != nil {
				if af.code == "57014" {
					af.kind = "timedOut"
				}
				switch af.kind {
				case "unavailable", "cancelled", "timedOut", "cleanupPending":
					throwKind = af.kind
					throwMsg = af.msg
				default:
					result = map[string]any{"status": "Query Error", "message": "Запрос не выполнен или его результат превышает ограничения: " + truncateRunes(af.msg, 700)}
				}
				return
			}
			expCmp := expRows
			actCmp := actRows
			if !ordered {
				expCmp = append([]string{}, expRows...)
				actCmp = append([]string{}, actRows...)
				sort.Strings(expCmp)
				sort.Strings(actCmp)
			}
			same := len(expCols) == len(actCols) && marshalJSON(expCmp) == marshalJSON(actCmp)
			if checkColumns && marshalJSON(expCols) != marshalJSON(actCols) {
				same = false
			}
			if !same {
				result = map[string]any{"status": "Wrong Answer", "message": fmt.Sprintf("Результат не совпал на наборе %d из %d.", i+1, len(casesRaw))}
				return
			}
		}
		result = map[string]any{"status": "Accepted", "message": fmt.Sprintf("Результат совпал на всех наборах: %d.", len(casesRaw))}
	}()

	if throwKind != "" {
		switch throwKind {
		case "cleanupPending":
			return map[string]any{"status": "Runner Unavailable", "message": "Не удалось подтвердить удаление контейнера SQL-проверки. Проверьте Docker Desktop; следующая попытка повторит очистку.", "cleanupPending": true}
		case "timedOut":
			if opCtx.Err() == context.DeadlineExceeded && ctx.Err() == nil {
				return map[string]any{"status": "Time Limit Exceeded", "message": "Превышено время проверки SQL."}
			}
			return map[string]any{"status": "Time Limit Exceeded", "message": "Превышено время проверки SQL."}
		case "cancelled":
			return map[string]any{"status": "Runner Unavailable", "message": "Проверка отменена."}
		case "unavailable":
			if opCtx.Err() == context.DeadlineExceeded && ctx.Err() == nil {
				return map[string]any{"status": "Time Limit Exceeded", "message": "Превышено время проверки SQL."}
			}
			return map[string]any{"status": "Runner Unavailable", "message": truncateRunes(throwMsg, 1000)}
		}
	}
	if opCtx.Err() == context.DeadlineExceeded && ctx.Err() == nil {
		// Overall timeout elapsed during a later phase without a throw.
		if result["status"] == "Internal Error" {
			return map[string]any{"status": "Time Limit Exceeded", "message": "Превышено время проверки SQL."}
		}
	}
	return result
}

// ---- HTTP dispatch ----

func writeArchiveResponse(w http.ResponseWriter, data []byte) {
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", "attachment; filename=academy-postgres.dump")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	w.WriteHeader(200)
	_, _ = w.Write(data)
}

func (m *postgresManager) pgWriteResult(w http.ResponseWriter, r pgResult) {
	if r.archive != nil {
		writeArchiveResponse(w, r.archive)
		return
	}
	writeJSON(w, r.status, r.body)
}

var pgSnapshotPaths = map[string]bool{
	"/api/postgres-snapshots/list": true, "/api/postgres-snapshots/save": true,
	"/api/postgres-snapshots/read": true, "/api/postgres-snapshots/restore": true,
	"/api/postgres-snapshots/delete": true,
}

var pgPersistentPaths = map[string]bool{
	"/api/persistent-postgres/status": true, "/api/persistent-postgres/start": true,
	"/api/persistent-postgres/resume": true, "/api/persistent-postgres/session": true,
	"/api/persistent-postgres/stop": true, "/api/persistent-postgres/query": true,
	"/api/persistent-postgres/reset": true, "/api/persistent-postgres/archive": true,
	"/api/persistent-postgres/delete": true, "/api/persistent-postgres/databases": true,
	"/api/persistent-postgres/select-database": true, "/api/persistent-postgres/acknowledge-restore": true,
	"/api/persistent-postgres/acknowledge-stop": true, "/api/persistent-postgres/delete-restored": true,
	"/api/persistent-postgres/restore": true,
}

var pgDockerPaths = map[string]bool{
	"/api/docker-postgres/status": true, "/api/docker-postgres/recover": true,
	"/api/docker-postgres/prepare": true, "/api/docker-postgres/start": true,
	"/api/docker-postgres/session": true, "/api/docker-postgres/stop": true,
	"/api/docker-postgres/query": true, "/api/docker-postgres/reset": true,
	"/api/docker-postgres/archive": true, "/api/docker-postgres/restore": true,
}

var pgLegacyPaths = map[string]bool{
	"/api/postgres/start": true, "/api/postgres/status": true,
	"/api/postgres/run": true, "/api/postgres/stop": true,
}

func bodySession(body map[string]any) string {
	s, _ := body["session"].(string)
	return s
}

func (m *postgresManager) handle(w http.ResponseWriter, r *http.Request, p string, body map[string]any) {
	ctx := r.Context()
	isSnap := pgSnapshotPaths[p]
	isPers := pgPersistentPaths[p]
	isDocker := pgDockerPaths[p]
	isLegacy := pgLegacyPaths[p]
	if !isSnap && !isPers && !isDocker && !isLegacy {
		writeJSON(w, 404, map[string]any{"error": "Маршрут не найден"})
		return
	}
	// Origin rules (POST only in practice; other methods fall through to 404
	// in the JS server after these blocks, but keeping the guard identical
	// for the listed paths is harmless because clients only use POST).
	if r.Method != http.MethodPost {
		writeJSON(w, 404, map[string]any{"error": "Маршрут не найден"})
		return
	}
	if isSnap {
		if !requireLocalOrigin(w, r, "Снимки доступны только в локальной собранной версии.", "Снимки доступны только через локальный адрес приложения.") {
			return
		}
		m.handleSnapshots(w, ctx, p, body)
		return
	}
	if !requireLocalOrigin(w, r, "Лаборатория доступна только в локальной собранной версии.", "Лаборатория доступна только через локальный адрес приложения.") {
		return
	}
	if isLegacy {
		// PGlite is not part of the Go backend: Docker-only PostgreSQL.
		writeJSON(w, 503, map[string]any{"ok": false, "error": "Встроенная PostgreSQL-лаборатория (PGlite) недоступна в Go-версии. Используйте Docker-лабораторию PostgreSQL."})
		return
	}
	if isPers {
		var result pgResult
		switch p {
		case "/api/persistent-postgres/status":
			result = m.persStatus()
		case "/api/persistent-postgres/start":
			result = m.persStart(ctx, body["confirmed"])
		case "/api/persistent-postgres/resume":
			result = m.persResume(ctx, body["confirmedCreate"] == true)
		case "/api/persistent-postgres/session":
			result = m.persCheckActive(ctx, bodySession(body))
		case "/api/persistent-postgres/query":
			q, _ := body["query"].(string)
			slot, _ := body["slot"].(string)
			result = m.persQuery(ctx, bodySession(body), slot, q)
		case "/api/persistent-postgres/reset":
			slot, _ := body["slot"].(string)
			result = m.persReset(bodySession(body), slot)
		case "/api/persistent-postgres/archive":
			result = m.persArchive(ctx, bodySession(body))
		case "/api/persistent-postgres/delete":
			result = m.persDeleteDatabase(ctx, body["confirmed"])
		case "/api/persistent-postgres/databases":
			result = m.persDatabases(ctx, bodySession(body))
		case "/api/persistent-postgres/select-database":
			db, _ := body["database"].(string)
			result = m.persSelectDatabase(ctx, bodySession(body), db)
		case "/api/persistent-postgres/acknowledge-restore":
			result = m.persAcknowledgeRestore(bodySession(body), body["confirmed"], body["expectedOperation"])
		case "/api/persistent-postgres/acknowledge-stop":
			result = m.persAcknowledgeStop(body["confirmed"], body["expectedOperation"])
		case "/api/persistent-postgres/delete-restored":
			db, _ := body["database"].(string)
			result = m.persDeleteRestoredDatabase(ctx, bodySession(body), db, body["confirmed"])
		case "/api/persistent-postgres/stop":
			result = m.persStop(ctx, bodySession(body))
		default:
			writeJSON(w, 404, map[string]any{"error": "Маршрут не найден"})
			return
		}
		m.pgWriteResult(w, result)
		return
	}
	// docker lab
	var result pgResult
	switch p {
	case "/api/docker-postgres/status":
		result = m.labStatus(ctx)
	case "/api/docker-postgres/recover":
		result = m.labRecover(ctx, body["confirmed"])
	case "/api/docker-postgres/prepare":
		result = m.labPrepare(ctx, body["confirmed"])
	case "/api/docker-postgres/start":
		result = m.labStart(ctx, body["confirmed"])
		if ctx.Err() != nil {
			if result.body != nil {
				if sess, ok := result.body["session"].(string); ok && sess != "" {
					_ = m.labStop(ctx, sess)
				}
			}
		}
	case "/api/docker-postgres/session":
		result = m.labSessionInfo(ctx, bodySession(body))
	case "/api/docker-postgres/query":
		q, _ := body["query"].(string)
		slot, _ := body["slot"].(string)
		result = m.labQuery(ctx, bodySession(body), slot, q)
	case "/api/docker-postgres/reset":
		slot, _ := body["slot"].(string)
		result = m.labReset(bodySession(body), slot)
	case "/api/docker-postgres/archive":
		result = m.labArchive(ctx, bodySession(body))
	case "/api/docker-postgres/stop":
		result = m.labStop(ctx, bodySession(body))
	default:
		writeJSON(w, 404, map[string]any{"error": "Маршрут не найден"})
		return
	}
	m.pgWriteResult(w, result)
}

func (m *postgresManager) handleSnapshots(w http.ResponseWriter, ctx context.Context, p string, body map[string]any) {
	defer func() {
		if rec := recover(); rec != nil {
			if se, ok := rec.(*snapshotError); ok {
				writeJSON(w, se.status, map[string]any{"error": se.msg})
				return
			}
			writeJSON(w, 503, map[string]any{"error": "Не удалось выполнить операцию с локальным снимком."})
		}
	}()
	snapFail := func(err error) bool {
		if err == nil {
			return false
		}
		if se, ok := err.(*snapshotError); ok {
			writeJSON(w, se.status, map[string]any{"error": se.msg})
		} else {
			writeJSON(w, 503, map[string]any{"error": "Не удалось выполнить операцию с локальным снимком."})
		}
		return true
	}
	switch {
	case strings.HasSuffix(p, "/list"):
		list, err := m.snapList()
		if snapFail(err) {
			return
		}
		writeJSON(w, 200, map[string]any{"ok": true, "snapshots": list})
	case strings.HasSuffix(p, "/save"):
		if body["confirmed"] != true {
			writeJSON(w, 400, map[string]any{"error": "Подтвердите создание снимка."})
			return
		}
		sourceRaw, hasSource := body["source"]
		if hasSource && sourceRaw != nil {
			if sourceRaw != "temporary" && sourceRaw != "persistent" {
				writeJSON(w, 400, map[string]any{"error": "Неизвестный источник базы."})
				return
			}
		}
		var result pgResult
		if hasSource && sourceRaw == "persistent" {
			result = m.persArchive(ctx, bodySession(body))
		} else {
			result = m.labArchive(ctx, bodySession(body))
		}
		if result.status != 200 {
			writeJSON(w, result.status, result.body)
			return
		}
		if ctx.Err() != nil {
			return
		}
		saved, err := m.snapSave(result.archive)
		if snapFail(err) {
			return
		}
		writeJSON(w, 201, map[string]any{"ok": true, "snapshot": saved})
	case strings.HasSuffix(p, "/delete"):
		if body["confirmed"] != true {
			writeJSON(w, 400, map[string]any{"error": "Подтвердите удаление снимка."})
			return
		}
		id, _ := body["id"].(string)
		if snapFail(m.snapDelete(id)) {
			return
		}
		writeJSON(w, 200, map[string]any{"ok": true})
	case strings.HasSuffix(p, "/restore"):
		if body["confirmed"] != true {
			writeJSON(w, 400, map[string]any{"error": "Подтвердите восстановление снимка."})
			return
		}
		id, _ := body["id"].(string)
		archive, err := m.snapRead(id)
		if snapFail(err) {
			return
		}
		result := m.labRestore(ctx, bodySession(body), archive, true)
		writeJSON(w, result.status, result.body)
	case strings.HasSuffix(p, "/read"):
		id, _ := body["id"].(string)
		archive, err := m.snapRead(id)
		if snapFail(err) {
			return
		}
		writeArchiveResponse(w, archive)
	default:
		writeJSON(w, 404, map[string]any{"error": "Маршрут не найден"})
	}
}

var _ = json.Marshal
var _ = regexp.MustCompile
