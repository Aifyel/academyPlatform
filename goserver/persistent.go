package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	_ "github.com/ncruces/go-sqlite3/driver"
)

const pgPersistentLabel = "academy.persistent-postgres"

var (
	pgPersistentUUIDRe = regexp.MustCompile(`^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$`)
	pgPasswordRe       = regexp.MustCompile(`^[0-9a-f]{48}$`)
	pgRestoredNameRe   = regexp.MustCompile(`^academy_(?:restored|pending)_[0-9a-f]{32}$`)
	pgRestoredOnlyRe   = regexp.MustCompile(`^academy_restored_[0-9a-f]{32}$`)
	pgOperationRe      = regexp.MustCompile(`^[0-9a-f]{32}$`)
	pgListableDBRe     = regexp.MustCompile(`^academy_(restored|pending)_[0-9a-f]{32}$`)
)

type persistentRecord struct {
	Version  int    `json:"version"`
	ID       string `json:"id"`
	Token    string `json:"token"`
	Password string `json:"password"`
	Endpoint string `json:"endpoint"`
}

func validPersistentRecord(r *persistentRecord) bool {
	return r != nil && r.Version == 1 && pgPersistentUUIDRe.MatchString(r.ID) && pgPersistentUUIDRe.MatchString(r.Token) &&
		pgPasswordRe.MatchString(r.Password) && localDockerEndpoint(r.Endpoint)
}

type persistentSession struct {
	record         persistentRecord
	containerID    string
	port           int
	database       string
	sql            *dockerSQL
	cleanupPending bool
	stopUncertain  bool
	stopOperation  string
}

func persistentFail(status int, msg string, extra map[string]any) pgResult {
	return pgFail(status, msg, extra)
}

func (m *postgresManager) persEnsureDir() error {
	if m.persistentDir == "" {
		return fmt.Errorf("Хранилище постоянной базы недоступно.")
	}
	if err := os.MkdirAll(m.persistentDir, 0o700); err != nil {
		return err
	}
	st, err := os.Lstat(m.persistentDir)
	if err != nil {
		return err
	}
	if !st.IsDir() || st.Mode()&os.ModeSymlink != 0 {
		return fmt.Errorf("Каталог постоянной базы недоступен или является ссылкой.")
	}
	return nil
}

func (m *postgresManager) persReadFile(name string, maxSize int64) ([]byte, error) {
	path := filepath.Join(m.persistentDir, name)
	st, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !st.Mode().IsRegular() || st.Mode()&os.ModeSymlink != 0 || st.Size() > maxSize {
		return nil, fmt.Errorf("повреждено")
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	if int64(len(data)) != st.Size() {
		return nil, fmt.Errorf("изменился")
	}
	return data, nil
}

func (m *postgresManager) persRead() (*persistentRecord, error) {
	if err := m.persEnsureDir(); err != nil {
		return nil, err
	}
	path := filepath.Join(m.persistentDir, "database.json")
	st, err := os.Lstat(path)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, fmt.Errorf("Описание постоянной базы повреждено или недоступно. Данные не изменены.")
	}
	if !st.Mode().IsRegular() || st.Mode()&os.ModeSymlink != 0 || st.Size() > 4096 {
		return nil, fmt.Errorf("Описание постоянной базы повреждено или недоступно. Данные не изменены.")
	}
	data, err := os.ReadFile(path)
	if err != nil || int64(len(data)) != st.Size() {
		return nil, fmt.Errorf("Описание постоянной базы повреждено или недоступно. Данные не изменены.")
	}
	var r persistentRecord
	if json.Unmarshal(data, &r) != nil || !validPersistentRecord(&r) {
		return nil, fmt.Errorf("Описание постоянной базы повреждено или недоступно. Данные не изменены.")
	}
	return &r, nil
}

func (m *postgresManager) persWriteAtomic(target string, data []byte, link bool) error {
	tmp := filepath.Join(m.persistentDir, "."+newUUID()+".part")
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	if _, err := f.Write(data); err != nil {
		f.Close()
		os.Remove(tmp)
		return err
	}
	if err := f.Sync(); err != nil {
		f.Close()
		os.Remove(tmp)
		return err
	}
	if err := f.Close(); err != nil {
		os.Remove(tmp)
		return err
	}
	dst := filepath.Join(m.persistentDir, target)
	if link {
		err = os.Link(tmp, dst)
		os.Remove(tmp)
		return err
	}
	err = os.Rename(tmp, dst)
	if err != nil {
		os.Remove(tmp)
	}
	return err
}

func (m *postgresManager) persWrite(r *persistentRecord) error {
	raw, _ := json.Marshal(r)
	return m.persWriteAtomic("database.json", raw, true)
}

func (m *postgresManager) persRewrite(r *persistentRecord) error {
	raw, _ := json.Marshal(r)
	return m.persWriteAtomic("database.json", raw, false)
}

func (m *postgresManager) persResolveEndpoint(ctx context.Context, r *persistentRecord) (string, bool) {
	host, ok := dockerEndpoint(ctx)
	if !ok {
		return "", false
	}
	if host != r.Endpoint {
		updated := *r
		updated.Endpoint = host
		if err := m.persRewrite(&updated); err != nil {
			return "", false
		}
		r.Endpoint = host
	}
	return host, true
}

func (m *postgresManager) persHasDeletionMarker() (bool, error) {
	_, err := os.Lstat(filepath.Join(m.persistentDir, "delete-intent.json"))
	if err == nil {
		return true, nil
	}
	if os.IsNotExist(err) {
		return false, nil
	}
	return false, err
}

func (m *postgresManager) persDeletionIntent(r *persistentRecord) (bool, error) {
	path := filepath.Join(m.persistentDir, "delete-intent.json")
	st, err := os.Lstat(path)
	if err != nil {
		if os.IsNotExist(err) {
			return false, nil
		}
		return false, fmt.Errorf("Повреждена отметка удаления. Данные не изменены.")
	}
	if !st.Mode().IsRegular() || st.Mode()&os.ModeSymlink != 0 || st.Size() > 256 {
		return false, fmt.Errorf("Повреждена отметка удаления. Данные не изменены.")
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return false, fmt.Errorf("Повреждена отметка удаления. Данные не изменены.")
	}
	var v map[string]any
	if json.Unmarshal(data, &v) != nil || v["id"] != r.ID || v["token"] != r.Token {
		return false, fmt.Errorf("Повреждена отметка удаления. Данные не изменены.")
	}
	return true, nil
}

func (m *postgresManager) persMarkDeletion(r *persistentRecord) error {
	raw, _ := json.Marshal(map[string]any{"id": r.ID, "token": r.Token})
	f, err := os.OpenFile(filepath.Join(m.persistentDir, "delete-intent.json"), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	_, werr := f.Write(raw)
	serr := f.Sync()
	cerr := f.Close()
	if werr != nil {
		return werr
	}
	if serr != nil {
		return serr
	}
	return cerr
}

// lease via a held SQLite BEGIN IMMEDIATE transaction, like the JS backend.
func (m *postgresManager) persAcquire() bool {
	if err := m.persEnsureDir(); err != nil {
		return false
	}
	m.persMu.Lock()
	if m.persLeaseTx != nil {
		m.persMu.Unlock()
		return true
	}
	m.persMu.Unlock()
	leaseFile := filepath.Join(m.persistentDir, "lease.sqlite")
	if st, err := os.Lstat(leaseFile); err == nil && st.Mode()&os.ModeSymlink != 0 {
		return false
	}
	db, err := sql.Open("sqlite3", "file:"+leaseFile+"?_pragma=busy_timeout(0)")
	if err != nil {
		return false
	}
	db.SetMaxOpenConns(1)
	tx, err := db.Begin()
	if err != nil {
		db.Close()
		return false
	}
	if _, err := tx.Exec(`CREATE TABLE IF NOT EXISTS lease (id INTEGER PRIMARY KEY)`); err != nil {
		tx.Rollback()
		db.Close()
		return false
	}
	// BEGIN IMMEDIATE semantics: take the reserved lock explicitly.
	if _, err := tx.Exec(`INSERT INTO lease VALUES (1)`); err != nil {
		// table may already contain the row from a previous holder in this
		// same transaction-less file; fall through with an update instead.
		if _, err2 := tx.Exec(`UPDATE lease SET id=1 WHERE id=1`); err2 != nil {
			tx.Rollback()
			db.Close()
			return false
		}
	}
	m.persMu.Lock()
	m.persLeaseDB = db
	m.persLeaseTx = tx
	m.persMu.Unlock()
	return true
}

func (m *postgresManager) persRelease() {
	m.persMu.Lock()
	tx := m.persLeaseTx
	db := m.persLeaseDB
	m.persLeaseTx = nil
	m.persLeaseDB = nil
	m.persMu.Unlock()
	if tx != nil {
		_ = tx.Rollback()
	}
	if db != nil {
		_ = db.Close()
	}
}

func persNames(r *persistentRecord) (string, string) {
	return "academy-pgdata-" + r.ID, "academy-persistent-pg-" + r.ID
}

func (m *postgresManager) persDocker(ctx context.Context, r *persistentRecord, args ...string) cmdResult {
	return dockerText(ctx, r.Endpoint, args, 5*time.Second, 50000)
}

// returns "owned" | "foreign" | "missing" | "unknown"
func (m *postgresManager) persInspectVolume(ctx context.Context, r *persistentRecord) string {
	volume, _ := persNames(r)
	inspect := m.persDocker(ctx, r, "volume", "inspect", volume)
	if cmdGood(inspect) {
		var v []struct {
			Name   string            `json:"Name"`
			Labels map[string]string `json:"Labels"`
		}
		if json.Unmarshal([]byte(inspect.output), &v) != nil || len(v) != 1 || v[0].Name != volume || v[0].Labels[pgPersistentLabel] != r.ID {
			return "foreign"
		}
		return "owned"
	}
	list := m.persDocker(ctx, r, "volume", "ls", "--filter", "name=^"+volume+"$", "--format", "{{.Name}}")
	if !cmdGood(list) {
		return "unknown"
	}
	if trim(list.output) != "" {
		return "unknown"
	}
	return "missing"
}

type persContainerInfo struct {
	state       string // running|stopped|missing|foreign|unknown
	containerID string
}

func (m *postgresManager) persInspectContainer(ctx context.Context, r *persistentRecord, knownID string) persContainerInfo {
	_, containerName := persNames(r)
	target := containerName
	if knownID != "" {
		if !pgContainerIDRe.MatchString(knownID) {
			return persContainerInfo{state: "unknown"}
		}
		target = knownID
	}
	inspection := m.persDocker(ctx, r, "inspect", target)
	if cmdGood(inspection) {
		var v []struct {
			Id     string `json:"Id"`
			Name   string `json:"Name"`
			Config struct {
				Labels map[string]string `json:"Labels"`
				Image  string            `json:"Image"`
			} `json:"Config"`
			Mounts []struct {
				Type        string `json:"Type"`
				Name        string `json:"Name"`
				Destination string `json:"Destination"`
			} `json:"Mounts"`
			HostConfig struct {
				PortBindings map[string][]struct {
					HostIp string `json:"HostIp"`
				} `json:"PortBindings"`
			} `json:"HostConfig"`
			State struct {
				Running bool `json:"Running"`
			} `json:"State"`
		}
		if json.Unmarshal([]byte(inspection.output), &v) != nil {
			return persContainerInfo{state: "unknown"}
		}
		if len(v) != 1 {
			return persContainerInfo{state: "foreign"}
		}
		c := v[0]
		volume, _ := persNames(r)
		mountOK := false
		for _, mo := range c.Mounts {
			if mo.Type == "volume" && mo.Name == volume && mo.Destination == "/var/lib/postgresql/data" {
				mountOK = true
			}
		}
		bindings := c.HostConfig.PortBindings["5432/tcp"]
		bindOK := len(bindings) > 0
		for _, b := range bindings {
			if b.HostIp != "127.0.0.1" {
				bindOK = false
			}
		}
		if !pgContainerIDRe.MatchString(c.Id) || (knownID != "" && c.Id != knownID) ||
			!strings.HasPrefix(c.Name, "/") || (knownID == "" && strings.TrimPrefix(c.Name, "/") != containerName) ||
			c.Config.Labels[pgPersistentLabel] != r.ID || c.Config.Image != pgImage || !mountOK || !bindOK {
			return persContainerInfo{state: "foreign"}
		}
		if c.State.Running {
			return persContainerInfo{state: "running", containerID: c.Id}
		}
		return persContainerInfo{state: "stopped", containerID: c.Id}
	}
	var args []string
	if knownID != "" {
		args = []string{"ps", "-a", "--no-trunc", "--filter", "id=" + knownID, "--format", "{{.ID}}"}
	} else {
		args = []string{"ps", "-a", "--filter", "name=^/" + containerName + "$", "--format", "{{.Names}}"}
	}
	list := m.persDocker(ctx, r, args...)
	if !cmdGood(list) {
		return persContainerInfo{state: "unknown"}
	}
	if trim(list.output) != "" {
		return persContainerInfo{state: "unknown"}
	}
	return persContainerInfo{state: "missing"}
}

// intent journals (restore-intent.json / stop-intent.json)
type persIntent struct {
	operation string
	pending   string
	restored  string
}

func (m *postgresManager) persIntentRead(filename string, r *persistentRecord) (*persIntent, bool, error) {
	// returns (intent, corrupt, err-for-missing-record-handling)
	if r == nil {
		if _, err := os.Lstat(filepath.Join(m.persistentDir, filename)); err != nil {
			if os.IsNotExist(err) {
				return nil, false, nil
			}
			return nil, true, nil
		}
		return nil, true, nil
	}
	data, err := m.persReadFile(filename, 512)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, false, nil
		}
		return nil, true, nil
	}
	var v map[string]any
	if json.Unmarshal(data, &v) != nil || v == nil {
		return nil, true, nil
	}
	keys := make([]string, 0, len(v))
	for k := range v {
		keys = append(keys, k)
	}
	dbID, _ := v["databaseId"].(string)
	op, _ := v["operation"].(string)
	if strings.Join(sortedStrings(keys), ",") != "databaseId,operation,version" || v["version"] != float64(1) ||
		!pgPersistentUUIDRe.MatchString(dbID) || dbID != r.ID || !pgOperationRe.MatchString(op) {
		return nil, true, nil
	}
	return &persIntent{operation: op, pending: "academy_pending_" + op, restored: "academy_restored_" + op}, false, nil
}

func (m *postgresManager) persIntentMark(filename, databaseID, operation string) error {
	if !pgPersistentUUIDRe.MatchString(databaseID) || !pgOperationRe.MatchString(operation) {
		return fmt.Errorf("некорректная отметка")
	}
	raw, _ := json.Marshal(map[string]any{"version": 1, "databaseId": databaseID, "operation": operation})
	return m.persWriteAtomic(filename, raw, true)
}

func (m *postgresManager) persIntentClear(filename string, r *persistentRecord, expected *string) error {
	value, corrupt, _ := m.persIntentRead(filename, r)
	if corrupt {
		return fmt.Errorf("отметка повреждена")
	}
	var got *string
	if value != nil {
		got = &value.operation
	}
	match := (got == nil && expected == nil) || (got != nil && expected != nil && *got == *expected)
	if !match {
		return fmt.Errorf("отметка изменилась")
	}
	if value != nil {
		return os.Remove(filepath.Join(m.persistentDir, filename))
	}
	return nil
}

func persIntentJSON(intent *persIntent, corrupt bool) any {
	if corrupt {
		return map[string]any{"corrupt": true}
	}
	if intent == nil {
		return nil
	}
	return map[string]any{"operation": intent.operation, "pending": intent.pending, "restored": intent.restored}
}

func persStopIntentJSON(intent *persIntent, corrupt bool) any {
	if corrupt {
		return map[string]any{"corrupt": true}
	}
	if intent == nil {
		return nil
	}
	return map[string]any{"operation": intent.operation}
}

func (m *postgresManager) persAttach(ctx context.Context, r persistentRecord, allowCreate bool) pgResult {
	if v := m.persInspectVolume(ctx, &r); v != "owned" {
		msg := "Не удалось подтвердить принадлежность тома. Данные не изменены."
		if v == "missing" {
			msg = "Том с данными не найден. Новый пустой том автоматически создан не будет."
		}
		_ = v
		return persistentFail(409, msg, nil)
	}
	volume, containerName := persNames(&r)
	c := m.persInspectContainer(ctx, &r, "")
	if c.state == "foreign" || c.state == "unknown" {
		return persistentFail(409, "Не удалось подтвердить принадлежность контейнера. Данные не изменены.", nil)
	}
	if ctx.Err() != nil {
		return persistentFail(400, "Запуск отменён. Том сохранён.", nil)
	}
	containerID := c.containerID
	if c.state == "missing" {
		if !allowCreate {
			return persistentFail(409, "Контейнер по прежнему имени не найден. Проверьте Docker Desktop: он мог быть переименован или ещё запускаться. Новый контейнер не создан.", map[string]any{"containerMissing": true})
		}
		args := []string{"run", "-d", "--name", containerName,
			"--label", pgPersistentLabel + "=" + r.ID,
			"--pull=never", "--restart=no",
			"--memory=512m", "--memory-swap=512m", "--cpus=1", "--pids-limit=128",
			"--publish", "127.0.0.1::5432",
			"--mount", "type=volume,source=" + volume + ",target=/var/lib/postgresql/data",
			"--env", "POSTGRES_USER=academy",
			"--env", "POSTGRES_DB=academy",
			"--env", "POSTGRES_PASSWORD=" + r.Password,
			pgImage}
		run := dockerText(ctx, r.Endpoint, args, 30*time.Second, 2000)
		if !cmdGood(run) {
			return persistentFail(503, "Контейнер не подтверждён. Том сохранён; проверьте состояние и повторите подключение.", nil)
		}
		containerID = trim(run.output)
		if !pgContainerIDRe.MatchString(containerID) {
			return persistentFail(503, "Docker не вернул полный ID контейнера. Том сохранён; проверьте Docker Desktop вручную.", nil)
		}
	} else if c.state == "stopped" {
		start := dockerText(ctx, r.Endpoint, []string{"start", containerID}, 30*time.Second, 50000)
		if !cmdGood(start) {
			return persistentFail(503, "Запуск контейнера не подтверждён. Том сохранён.", nil)
		}
	}
	verified := m.persInspectContainer(ctx, &r, containerID)
	if verified.state != "running" {
		return persistentFail(503, "Контейнер запущен не подтверждённо или не соответствует конфигурации. Том сохранён.", nil)
	}
	deadline := time.Now().Add(90 * time.Second)
	for time.Now().Before(deadline) && ctx.Err() == nil {
		ready := dockerText(ctx, r.Endpoint, []string{"exec", containerID, "pg_isready", "-U", "academy", "-d", "academy"}, 5*time.Second, 50000)
		if cmdGood(ready) {
			portRes := dockerText(ctx, r.Endpoint, []string{"port", containerID, "5432/tcp"}, 5*time.Second, 50000)
			if mm := pgPortRe.FindStringSubmatch(portRes.output); cmdGood(portRes) && mm != nil {
				if n, err := strconv.Atoi(mm[1]); err == nil && n > 0 && n <= 65535 {
					sess := &persistentSession{
						record: r, containerID: containerID, port: n, database: "academy",
						sql: newDockerSQL(n, r.Password, "academy"),
					}
					m.persMu.Lock()
					m.persActive = sess
					m.persMu.Unlock()
					return pgOK(200, map[string]any{
						"session": r.Token, "host": "127.0.0.1", "port": n, "user": "academy", "database": "academy", "password": r.Password,
					})
				}
			}
		}
		select {
		case <-ctx.Done():
		case <-time.After(500 * time.Millisecond):
		}
	}
	return persistentFail(503, "PostgreSQL не готов или подключение отменено. Том сохранён; контейнер может остаться запущенным.", nil)
}

func persOK(body map[string]any) pgResult { return pgOK(200, body) }

func (m *postgresManager) persQuarantine(r *persistentSession) pgResult {
	r.cleanupPending = true
	r.stopUncertain = true
	if r.stopOperation == "" {
		op := uuidNoDashes()
		if err := m.persIntentMark("stop-intent.json", r.record.ID, op); err == nil {
			r.stopOperation = op
		}
	}
	if r.sql != nil {
		r.sql.close()
	}
	return persistentFail(503, "Состояние контейнера, тома или порта не подтверждено. Проверьте Docker Desktop и повторите остановку.", map[string]any{"cleanupPending": true})
}

func uuidNoDashes() string {
	return strings.ReplaceAll(newUUID(), "-", "")
}

func (m *postgresManager) persCheckActive(ctx context.Context, token string) pgResult {
	m.persMu.Lock()
	active := m.persActive
	busy := m.persBusy
	closed := m.persClosed
	queries := m.persActiveQueries
	m.persMu.Unlock()
	if active == nil || token != active.record.Token {
		return persistentFail(410, "Подключение отсутствует. Подключите базу снова.", nil)
	}
	if busy || closed || queries > 0 {
		return persistentFail(409, "База занята. Дождитесь завершения SQL-запросов.", nil)
	}
	if active.cleanupPending {
		return persOK(map[string]any{"session": active.record.Token, "cleanupPending": true})
	}
	m.persMu.Lock()
	m.persBusy = true
	m.persMu.Unlock()
	defer func() {
		m.persMu.Lock()
		m.persBusy = false
		m.persMu.Unlock()
	}()
	r := active.record
	if m.persInspectVolume(ctx, &r) != "owned" {
		return m.persQuarantine(active)
	}
	c := m.persInspectContainer(ctx, &r, active.containerID)
	if c.state != "running" {
		return m.persQuarantine(active)
	}
	portRes := m.persDocker(ctx, &r, "port", active.containerID, "5432/tcp")
	mm := pgPortRe.FindStringSubmatch(portRes.output)
	if !cmdGood(portRes) || mm == nil {
		return m.persQuarantine(active)
	}
	if n, _ := strconv.Atoi(mm[1]); n != active.port {
		return m.persQuarantine(active)
	}
	return persOK(map[string]any{
		"session": r.Token, "host": "127.0.0.1", "port": active.port, "user": "academy", "database": active.database, "password": r.Password,
	})
}

func (m *postgresManager) persStopActive(ctx context.Context) bool {
	m.persMu.Lock()
	r := m.persActive
	m.persMu.Unlock()
	if r == nil {
		return true
	}
	r.cleanupPending = true
	if r.sql != nil {
		r.sql.close()
	}
	if r.stopOperation == "" {
		op := uuidNoDashes()
		if err := m.persIntentMark("stop-intent.json", r.record.ID, op); err != nil {
			r.stopUncertain = true
			return false
		}
		r.stopOperation = op
	}
	intent, corrupt, _ := m.persIntentRead("stop-intent.json", &r.record)
	if corrupt || intent == nil || intent.operation != r.stopOperation {
		r.stopUncertain = true
		return false
	}
	if !pgContainerIDRe.MatchString(r.containerID) {
		r.stopUncertain = true
		return false
	}
	rec := r.record
	inspected := m.persInspectContainer(ctx, &rec, r.containerID)
	if inspected.state != "stopped" && inspected.state != "missing" {
		if inspected.state != "running" {
			r.stopUncertain = true
			return false
		}
		stopped := dockerText(ctx, rec.Endpoint, []string{"stop", "--time", "5", r.containerID}, 20*time.Second, 50000)
		if !cmdGood(stopped) || m.persInspectContainer(ctx, &rec, r.containerID).state != "stopped" {
			r.stopUncertain = true
			return false
		}
	}
	if !r.stopUncertain {
		op := r.stopOperation
		if err := m.persIntentClear("stop-intent.json", &rec, &op); err != nil {
			// JS ignores clear result here except via stopRecovery reporting.
		}
	}
	m.persMu.Lock()
	if m.persActive == r {
		m.persActive = nil
	}
	m.persMu.Unlock()
	return true
}

func persCleanupFailure() pgResult {
	return persistentFail(409, "Остановка не подтверждена. Проверьте Docker Desktop и повторите остановку.", map[string]any{"cleanupPending": true})
}

func (m *postgresManager) persStatus() pgResult {
	record, err := m.persRead()
	if err != nil {
		return persistentFail(503, err.Error(), nil)
	}
	if record == nil {
		if has, herr := m.persHasDeletionMarker(); herr != nil {
			return persistentFail(503, herr.Error(), nil)
		} else if has {
			return persistentFail(503, "Обнаружена незавершённая отметка удаления без регистрации. Проверьте Docker и файлы вручную.", nil)
		}
	}
	deleting := false
	if record != nil {
		d, derr := m.persDeletionIntent(record)
		if derr != nil {
			return persistentFail(503, derr.Error(), nil)
		}
		deleting = d
	}
	m.persMu.Lock()
	active := m.persActive
	busy := m.persBusy
	m.persMu.Unlock()
	cleanupPending := false
	if active != nil && active.cleanupPending {
		cleanupPending = true
	}
	restoreIntent, restoreCorrupt, _ := (*postgresManager)(m).persIntentRead("restore-intent.json", record)
	stopIntent, stopCorrupt, _ := m.persIntentRead("stop-intent.json", record)
	return persOK(map[string]any{
		"exists": record != nil, "connected": active != nil, "cleanupPending": cleanupPending,
		"busy": busy, "deleting": deleting,
		"restoreRecovery": persIntentJSON(restoreIntent, restoreCorrupt),
		"stopRecovery":    persStopIntentJSON(stopIntent, stopCorrupt),
	})
}

func (m *postgresManager) persStart(ctx context.Context, confirmed any) pgResult {
	if confirmed != true {
		return persistentFail(400, "Подтвердите создание постоянной базы.", nil)
	}
	m.persMu.Lock()
	if m.persClosed || m.persBusy || m.persActive != nil {
		m.persMu.Unlock()
		return persistentFail(409, "Операция уже выполняется.", nil)
	}
	m.persMu.Unlock()
	if ctx.Err() != nil {
		return persistentFail(400, "Операция отменена.", nil)
	}
	if !m.persAcquire() {
		return persistentFail(409, "Постоянная база занята другим экземпляром приложения.", nil)
	}
	m.persMu.Lock()
	m.persBusy = true
	m.persMu.Unlock()
	keep := false
	defer func() {
		m.persMu.Lock()
		m.persBusy = false
		m.persMu.Unlock()
		if !keep {
			m.persRelease()
		}
	}()
	record, err := m.persRead()
	if err != nil {
		return persistentFail(503, err.Error(), nil)
	}
	if record != nil {
		return persistentFail(409, "Постоянная база уже зарегистрирована. Используйте подключение.", nil)
	}
	if has, _ := m.persHasDeletionMarker(); has {
		return persistentFail(409, "Обнаружена незавершённая отметка удаления. Создание заблокировано.", nil)
	}
	if intent, corrupt, _ := m.persIntentRead("stop-intent.json", nil); intent != nil || corrupt {
		return persistentFail(409, "Обнаружена отметка остановки без регистрации. Проверьте Docker и файлы вручную.", nil)
	}
	if _, err := os.Lstat(filepath.Join(m.persistentDir, "restore-intent.json")); err == nil {
		return persistentFail(409, "Обнаружена отметка восстановления без регистрации. Проверьте данные вручную.", nil)
	} else if !os.IsNotExist(err) {
		return persistentFail(503, "Не удалось создать постоянную базу. Данные автоматически не удалялись.", nil)
	}
	host, ok := dockerEndpoint(ctx)
	if !ok {
		return persistentFail(503, "Локальный Docker недоступен.", nil)
	}
	img := dockerText(ctx, host, []string{"image", "inspect", pgImage}, 5*time.Second, 50000)
	if !cmdGood(img) {
		return persistentFail(503, "Образ postgres:17 не найден. Загрузите его в разделе временной лаборатории после подтверждения.", nil)
	}
	existing := dockerText(ctx, host, []string{"volume", "ls", "--filter", "label=" + pgPersistentLabel, "--format", "{{.Name}}"}, 5*time.Second, 50000)
	if !cmdGood(existing) {
		return persistentFail(503, "Не удалось проверить существующие тома. Создание отменено.", nil)
	}
	if trim(existing.output) != "" {
		return persistentFail(409, "Найдены существующие тома академии без этого описания. Создание отменено; проверьте Docker Desktop и резервные копии.", nil)
	}
	if ctx.Err() != nil {
		return persistentFail(400, "Операция отменена.", nil)
	}
	r := persistentRecord{
		Version: 1, ID: newUUID(), Token: newUUID(), Password: randHex(24), Endpoint: host,
	}
	volumeName, _ := persNames(&r)
	vol := dockerText(ctx, host, []string{"volume", "create", "--label", pgPersistentLabel + "=" + r.ID, volumeName}, 30*time.Second, 50000)
	if !cmdGood(vol) || m.persInspectVolume(ctx, &r) != "owned" {
		return persistentFail(503, "Создание тома не подтверждено. Проверьте Docker Desktop: мог остаться том с меткой academy.persistent-postgres.", nil)
	}
	if err := m.persWrite(&r); err != nil {
		return persistentFail(503, "Не удалось сохранить описание базы. Том мог остаться в Docker; автоматическое удаление не выполнялось.", nil)
	}
	result := m.persAttach(ctx, r, true)
	m.persMu.Lock()
	keep = m.persActive != nil
	m.persMu.Unlock()
	return result
}

func (m *postgresManager) persResume(ctx context.Context, confirmedCreate bool) pgResult {
	m.persMu.Lock()
	active := m.persActive
	closed := m.persClosed
	busy := m.persBusy
	m.persMu.Unlock()
	if active != nil && !closed && !busy {
		return m.persCheckActive(ctx, active.record.Token)
	}
	if closed || busy {
		return persistentFail(409, "Операция уже выполняется.", nil)
	}
	if !m.persAcquire() {
		return persistentFail(409, "Постоянная база занята другим экземпляром приложения.", nil)
	}
	m.persMu.Lock()
	m.persBusy = true
	m.persMu.Unlock()
	keep := false
	defer func() {
		m.persMu.Lock()
		m.persBusy = false
		m.persMu.Unlock()
		if !keep {
			m.persRelease()
		}
	}()
	r, err := m.persRead()
	if err != nil {
		return persistentFail(503, err.Error(), nil)
	}
	if r == nil {
		return persistentFail(404, "Постоянная база ещё не создана.", nil)
	}
	if intent, corrupt, _ := m.persIntentRead("stop-intent.json", r); intent != nil || corrupt {
		return persistentFail(409, "Остановка не подтверждена. Проверьте Docker и отметку остановки перед подключением.", nil)
	}
	if deleting, derr := m.persDeletionIntent(r); derr != nil {
		return persistentFail(503, derr.Error(), nil)
	} else if deleting {
		return persistentFail(409, "Удаление базы не завершено. Повторите удаление; подключение заблокировано.", nil)
	}
	if _, ok := m.persResolveEndpoint(ctx, r); !ok {
		return persistentFail(503, "Локальный Docker endpoint недоступен. Данные не изменены.", nil)
	}
	result := m.persAttach(ctx, *r, confirmedCreate)
	m.persMu.Lock()
	keep = m.persActive != nil
	m.persMu.Unlock()
	return result
}

func (m *postgresManager) persActiveSession(token string) (*persistentSession, *pgResult) {
	m.persMu.Lock()
	active := m.persActive
	m.persMu.Unlock()
	if active == nil || token != active.record.Token {
		r := persistentFail(410, "Подключение отсутствует. Подключите базу снова.", nil)
		return nil, &r
	}
	if active.cleanupPending {
		r := persCleanupFailure()
		return nil, &r
	}
	return active, nil
}

func (m *postgresManager) persQuery(ctx context.Context, token, slot, query string) pgResult {
	active, bad := m.persActiveSession(token)
	if bad != nil {
		// token mismatch uses a different message in JS for query; persActiveSession already returns it.
		return *bad
	}
	m.persMu.Lock()
	busy := m.persBusy
	closed := m.persClosed
	m.persMu.Unlock()
	if busy || closed {
		return persistentFail(409, "База занята.", nil)
	}
	m.persMu.Lock()
	m.persActiveQueries++
	m.persMu.Unlock()
	defer func() {
		m.persMu.Lock()
		m.persActiveQueries--
		m.persMu.Unlock()
	}()
	return active.sql.run(ctx, slot, query)
}

func (m *postgresManager) persReset(token, slot string) pgResult {
	active, bad := m.persActiveSession(token)
	if bad != nil {
		return *bad
	}
	m.persMu.Lock()
	busy := m.persBusy
	closed := m.persClosed
	m.persMu.Unlock()
	if busy || closed {
		return persistentFail(409, "База занята.", nil)
	}
	return active.sql.reset(slot)
}

func (m *postgresManager) persArchive(ctx context.Context, token string) pgResult {
	active, bad := m.persActiveSession(token)
	if bad != nil {
		return *bad
	}
	m.persMu.Lock()
	busy := m.persBusy || m.persClosed || m.persActiveQueries > 0
	m.persMu.Unlock()
	if busy {
		return persistentFail(409, "База занята. Дождитесь завершения SQL-запросов.", nil)
	}
	if ctx.Err() != nil {
		return persistentFail(400, "Экспорт отменён.", nil)
	}
	m.persMu.Lock()
	m.persBusy = true
	m.persMu.Unlock()
	defer func() {
		m.persMu.Lock()
		m.persBusy = false
		m.persMu.Unlock()
	}()
	r := active.record
	args := []string{"--host", r.Endpoint, "exec", "--env", "PGPASSWORD=" + r.Password, active.containerID,
		"pg_dump", "--host=127.0.0.1", "--username=academy", "--dbname=" + active.database, "--format=custom", "--no-owner", "--no-acl"}
	out := runTransfer(ctx, "docker", args, nil, 60*time.Second, maxPostgresArchiveBytes, pinnedDockerEnv())
	if out.code == nil || *out.code != 0 || out.failed || out.aborted || out.timedOut || out.truncated || !isPostgresArchive(out.output) {
		msg := "Экспорт не завершён."
		if out.truncated {
			msg = "Архив превышает 16 МиБ."
		}
		return persistentFail(503, msg, nil)
	}
	return pgResult{status: 200, archive: out.output}
}

func (m *postgresManager) persPsql(ctx context.Context, active *persistentSession, dbname, command string, timeout time.Duration, maxOut int) cmdResult {
	r := active.record
	args := []string{"--host", r.Endpoint, "exec", "--env", "PGPASSWORD=" + r.Password, active.containerID,
		"psql", "--host=127.0.0.1", "--username=academy", "--dbname=" + dbname, "--no-psqlrc", "--set", "ON_ERROR_STOP=1", "--command", command}
	return runTransferText(ctx, args, timeout, maxOut)
}

func runTransferText(ctx context.Context, args []string, timeout time.Duration, maxOut int) cmdResult {
	// psql runs through the regular text command helper with a pinned env.
	full := args
	res := runCommand(ctx, "docker", full, runOpts{timeout: timeout, maxOutput: maxOut, env: pinnedDockerEnv()})
	return res
}

func (m *postgresManager) persDatabases(ctx context.Context, token string) pgResult {
	active, bad := m.persActiveSession(token)
	if bad != nil {
		return *bad
	}
	m.persMu.Lock()
	busy := m.persBusy || m.persClosed || m.persActiveQueries > 0
	m.persMu.Unlock()
	if busy {
		return persistentFail(409, "База занята. Дождитесь завершения SQL-запросов.", nil)
	}
	m.persMu.Lock()
	m.persBusy = true
	m.persMu.Unlock()
	defer func() {
		m.persMu.Lock()
		m.persBusy = false
		m.persMu.Unlock()
	}()
	r := active.record
	args := []string{"--host", r.Endpoint, "exec", "--env", "PGPASSWORD=" + r.Password, active.containerID,
		"psql", "--host=127.0.0.1", "--username=academy", "--dbname=postgres", "--no-psqlrc", "--tuples-only", "--no-align",
		"--command", "SELECT datname FROM pg_database WHERE datname ~ '^academy_(restored|pending)_[0-9a-f]{32}$' ORDER BY datname LIMIT 1001"}
	out := runCommand(ctx, "docker", args, runOpts{timeout: 15 * time.Second, maxOutput: 60000, env: pinnedDockerEnv()})
	if !cmdGood(out) {
		return persistentFail(503, "Не удалось получить список восстановленных баз.", nil)
	}
	entries := []string{}
	for _, line := range strings.Split(strings.ReplaceAll(out.output, "\r\n", "\n"), "\n") {
		if trim(line) != "" {
			entries = append(entries, trim(line))
		}
	}
	if len(entries) > 1000 {
		return persistentFail(503, "Некорректный или слишком большой список баз.", nil)
	}
	for _, n := range entries {
		if !pgListableDBRe.MatchString(n) {
			return persistentFail(503, "Некорректный или слишком большой список баз.", nil)
		}
	}
	databases := []string{"academy"}
	pending := []string{}
	for _, n := range entries {
		if strings.HasPrefix(n, "academy_restored_") {
			databases = append(databases, n)
		} else {
			pending = append(pending, n)
		}
	}
	intent, corrupt, _ := m.persIntentRead("restore-intent.json", &r)
	return persOK(map[string]any{
		"current": active.database, "databases": databases, "pending": pending,
		"restoreRecovery": persIntentJSON(intent, corrupt),
	})
}

func (m *postgresManager) persSelectDatabase(ctx context.Context, token, database string) pgResult {
	active, bad := m.persActiveSession(token)
	if bad != nil {
		return *bad
	}
	m.persMu.Lock()
	busy := m.persBusy || m.persClosed || m.persActiveQueries > 0
	m.persMu.Unlock()
	if busy {
		return persistentFail(409, "База занята. Дождитесь завершения SQL-запросов.", nil)
	}
	if database != "academy" && !pgRestoredOnlyRe.MatchString(database) {
		return persistentFail(400, "Недопустимое имя базы.", nil)
	}
	m.persMu.Lock()
	m.persBusy = true
	m.persMu.Unlock()
	defer func() {
		m.persMu.Lock()
		m.persBusy = false
		m.persMu.Unlock()
	}()
	r := active.record
	args := []string{"--host", r.Endpoint, "exec", "--env", "PGPASSWORD=" + r.Password, active.containerID,
		"psql", "--host=127.0.0.1", "--username=academy", "--dbname=postgres", "--no-psqlrc", "--tuples-only", "--no-align",
		"--command", "SELECT datname FROM pg_database WHERE datname = '" + database + "'"}
	out := runCommand(ctx, "docker", args, runOpts{timeout: 15 * time.Second, maxOutput: 2000, env: pinnedDockerEnv()})
	if !cmdGood(out) || trim(out.output) != database {
		return persistentFail(409, "База не найдена или не подтверждена.", nil)
	}
	old := active.sql
	active.sql = newDockerSQL(active.port, r.Password, database)
	active.database = database
	if old != nil {
		old.close()
	}
	return persOK(map[string]any{"database": database})
}

func (m *postgresManager) persDeleteRestoredDatabase(ctx context.Context, token, database string, confirmed any) pgResult {
	active, bad := m.persActiveSession(token)
	if bad != nil {
		return *bad
	}
	if confirmed != true || !pgRestoredNameRe.MatchString(database) {
		return persistentFail(400, "Подтвердите удаление разрешённой базы восстановления.", nil)
	}
	m.persMu.Lock()
	busy := m.persBusy || m.persClosed || m.persActiveQueries > 0
	m.persMu.Unlock()
	if busy {
		return persistentFail(409, "База занята. Дождитесь завершения SQL-запросов.", nil)
	}
	if database == active.database {
		return persistentFail(409, "Нельзя удалить текущую базу. Сначала переключитесь на другую.", nil)
	}
	m.persMu.Lock()
	m.persBusy = true
	m.persMu.Unlock()
	defer func() {
		m.persMu.Lock()
		m.persBusy = false
		m.persMu.Unlock()
	}()
	r := active.record
	if intent, corrupt, _ := m.persIntentRead("restore-intent.json", &r); intent != nil || corrupt {
		return persistentFail(409, "Сначала проверьте и подтвердите результат восстановления.", nil)
	}
	if m.persInspectVolume(ctx, &r) != "owned" || m.persInspectContainer(ctx, &r, active.containerID).state != "running" {
		return m.persQuarantine(active)
	}
	dispatched := true
	out := m.persPsql(ctx, active, "postgres", "DROP DATABASE "+database, 30*time.Second, 4000)
	if !cmdGood(out) {
		_ = dispatched
		return persistentFail(503, "Удаление не подтверждено: база может быть занята или уже удалена. Обновите список и проверьте PostgreSQL перед повтором.", nil)
	}
	return persOK(map[string]any{"database": database})
}

func (m *postgresManager) persRestore(ctx context.Context, token string, archive []byte, confirmed any) pgResult {
	active, bad := m.persActiveSession(token)
	if bad != nil {
		return *bad
	}
	if confirmed != true || !isPostgresArchive(archive) || len(archive) > maxPostgresArchiveBytes {
		return persistentFail(400, "Подтвердите восстановление доверенного архива PostgreSQL custom до 16 МиБ.", nil)
	}
	m.persMu.Lock()
	busy := m.persBusy || m.persClosed || m.persActiveQueries > 0
	m.persMu.Unlock()
	if busy {
		return persistentFail(409, "База занята. Дождитесь завершения SQL-запросов.", nil)
	}
	if ctx.Err() != nil {
		return persistentFail(400, "Восстановление отменено.", nil)
	}
	m.persMu.Lock()
	m.persBusy = true
	m.persMu.Unlock()
	defer func() {
		m.persMu.Lock()
		m.persBusy = false
		m.persMu.Unlock()
	}()
	r := active.record
	if intent, corrupt, _ := m.persIntentRead("restore-intent.json", &r); intent != nil || corrupt {
		return persistentFail(409, "Предыдущее восстановление не подтверждено. Проверьте состояние и снимите отметку после ручной проверки.", nil)
	}
	op := uuidNoDashes()
	pending := "academy_pending_" + op
	restored := "academy_restored_" + op
	if err := m.persIntentMark("restore-intent.json", r.ID, op); err != nil {
		return persistentFail(503, "Результат восстановления неизвестен. Исходная база не заменена; проверьте "+pending+" и "+restored+".", nil)
	}
	created := m.persPsql(ctx, active, "postgres", "CREATE DATABASE "+pending+" TEMPLATE template0", 30*time.Second, 4000)
	if !cmdGood(created) || ctx.Err() != nil {
		return persistentFail(503, "Создание новой базы не подтверждено. Исходная база не заменена. Проверьте Docker и базу "+pending+".", nil)
	}
	args := []string{"--host", r.Endpoint, "exec", "-i", "--env", "PGPASSWORD=" + r.Password, active.containerID,
		"pg_restore", "--host=127.0.0.1", "--username=academy", "--dbname=" + pending, "--exit-on-error", "--single-transaction", "--no-owner", "--no-acl"}
	result := runTransfer(ctx, "docker", args, archive, 60*time.Second, 65536, pinnedDockerEnv())
	if result.code == nil || *result.code != 0 || result.failed || result.aborted || result.timedOut || result.truncated || ctx.Err() != nil {
		return persistentFail(503, "Восстановление не подтверждено. Исходная база не заменена. Незавершённая база "+pending+" сохранена для проверки; процесс в контейнере может ещё работать.", nil)
	}
	renamed := m.persPsql(ctx, active, "postgres", "ALTER DATABASE "+pending+" RENAME TO "+restored, 30*time.Second, 4000)
	if !cmdGood(renamed) {
		return persistentFail(503, "Публикация восстановления не подтверждена. Исходная база не заменена. Обновите список и проверьте "+pending+" и "+restored+".", nil)
	}
	return persOK(map[string]any{"database": restored})
}

func (m *postgresManager) persAcknowledgeRestore(token string, confirmed any, expectedOperation any) pgResult {
	active, bad := m.persActiveSession(token)
	if bad != nil {
		return *bad
	}
	var expected *string
	valid := true
	if expectedOperation == nil {
		expected = nil
	} else if s, ok := expectedOperation.(string); ok && pgOperationRe.MatchString(s) {
		v := s
		expected = &v
	} else {
		valid = false
	}
	if confirmed != true || !valid {
		return persistentFail(400, "Подтвердите ручную проверку восстановления.", nil)
	}
	m.persMu.Lock()
	busy := m.persBusy || m.persClosed || m.persActiveQueries > 0
	m.persMu.Unlock()
	if busy {
		return persistentFail(409, "База занята. Дождитесь завершения SQL-запросов.", nil)
	}
	m.persMu.Lock()
	m.persBusy = true
	m.persMu.Unlock()
	defer func() {
		m.persMu.Lock()
		m.persBusy = false
		m.persMu.Unlock()
	}()
	if err := m.persIntentClear("restore-intent.json", &active.record, expected); err != nil {
		return persistentFail(409, "Отметка восстановления повреждена или изменилась. Обновите состояние и проверьте вручную.", nil)
	}
	return persOK(map[string]any{})
}

func (m *postgresManager) persAcknowledgeStop(confirmed any, expectedOperation any) pgResult {
	s, ok := expectedOperation.(string)
	if confirmed != true || !ok || !pgOperationRe.MatchString(s) {
		return persistentFail(400, "Подтвердите ручную проверку конкретной остановки.", nil)
	}
	m.persMu.Lock()
	if m.persClosed || m.persBusy || m.persActive != nil {
		m.persMu.Unlock()
		return persistentFail(409, "Остановите активную сессию и дождитесь завершения операций.", nil)
	}
	m.persMu.Unlock()
	if !m.persAcquire() {
		return persistentFail(409, "Постоянная база занята другим экземпляром приложения.", nil)
	}
	m.persMu.Lock()
	m.persBusy = true
	m.persMu.Unlock()
	defer func() {
		m.persMu.Lock()
		m.persBusy = false
		m.persMu.Unlock()
		m.persRelease()
	}()
	r, err := m.persRead()
	if err != nil || r == nil {
		return persistentFail(409, "Отметка остановки повреждена или изменилась. Проверьте файлы и Docker вручную.", nil)
	}
	exp := s
	if err := m.persIntentClear("stop-intent.json", r, &exp); err != nil {
		return persistentFail(409, "Отметка остановки повреждена или изменилась. Проверьте файлы и Docker вручную.", nil)
	}
	return persOK(map[string]any{})
}

func (m *postgresManager) persDeleteDatabase(ctx context.Context, confirmed any) pgResult {
	if confirmed != true {
		return persistentFail(400, "Подтвердите безвозвратное удаление постоянной базы.", nil)
	}
	m.persMu.Lock()
	if m.persClosed || m.persBusy || m.persActive != nil {
		m.persMu.Unlock()
		return persistentFail(409, "Остановите подключение к базе перед удалением.", nil)
	}
	m.persMu.Unlock()
	if !m.persAcquire() {
		return persistentFail(409, "Постоянная база занята другим экземпляром приложения.", nil)
	}
	m.persMu.Lock()
	m.persBusy = true
	m.persMu.Unlock()
	defer func() {
		m.persMu.Lock()
		m.persBusy = false
		m.persMu.Unlock()
		m.persRelease()
	}()
	r, err := m.persRead()
	if err != nil {
		return persistentFail(503, err.Error(), nil)
	}
	if r == nil {
		return persistentFail(404, "База не зарегистрирована.", nil)
	}
	if intent, corrupt, _ := m.persIntentRead("stop-intent.json", r); intent != nil || corrupt {
		return persistentFail(409, "Сначала проверьте и подтвердите состояние остановки.", nil)
	}
	if intent, corrupt, _ := m.persIntentRead("restore-intent.json", r); intent != nil || corrupt {
		return persistentFail(409, "Обнаружено незавершённое восстановление. Перед удалением проверьте состояние и снимите отметку.", nil)
	}
	if _, ok := m.persResolveEndpoint(ctx, r); !ok {
		return persistentFail(503, "Локальный Docker endpoint недоступен. Данные не изменены.", nil)
	}
	intent, derr := m.persDeletionIntent(r)
	if derr != nil {
		return persistentFail(503, derr.Error(), nil)
	}
	v := m.persInspectVolume(ctx, r)
	c := m.persInspectContainer(ctx, r, "")
	if !(v == "owned" || v == "missing") || !(c.state == "stopped" || c.state == "missing") {
		return persistentFail(409, "Том или контейнер недоступен, чужой или запущен. Удаление отменено.", nil)
	}
	if !intent && v != "owned" {
		return persistentFail(409, "Том не найден. Регистрация сохранена для восстановления.", nil)
	}
	if !intent {
		if err := m.persMarkDeletion(r); err != nil {
			return persistentFail(503, "Удаление не завершено. Проверьте Docker и повторите операцию; данные могут быть частично удалены.", nil)
		}
		intent = true
	}
	volumeName, _ := persNames(r)
	if c.state == "stopped" {
		_ = dockerText(ctx, r.Endpoint, []string{"rm", c.containerID}, 30*time.Second, 50000)
		c = m.persInspectContainer(ctx, r, c.containerID)
		if c.state != "missing" {
			return persistentFail(503, "Удаление контейнера не подтверждено. Повторите удаление; подключение заблокировано.", nil)
		}
		if m.persInspectContainer(ctx, r, "").state != "missing" {
			return persistentFail(503, "Имя контейнера занято или его состояние неизвестно. Проверьте Docker вручную; том сохранён.", nil)
		}
	}
	v = m.persInspectVolume(ctx, r)
	if v == "owned" {
		_ = dockerText(ctx, r.Endpoint, []string{"volume", "rm", volumeName}, 30*time.Second, 50000)
		v = m.persInspectVolume(ctx, r)
	}
	if v != "missing" {
		return persistentFail(503, "Удаление тома не подтверждено. Повторите удаление; подключение заблокировано.", nil)
	}
	current, err := m.persRead()
	if err != nil || current == nil || current.ID != r.ID || current.Token != r.Token {
		return persistentFail(503, "Регистрация изменилась. Проверьте файлы и Docker вручную.", nil)
	}
	if intentNow, derr := m.persDeletionIntent(current); derr != nil || !intentNow {
		return persistentFail(503, "Регистрация изменилась. Проверьте файлы и Docker вручную.", nil)
	}
	if err := os.Remove(filepath.Join(m.persistentDir, "database.json")); err != nil {
		return persistentFail(503, "Удаление не завершено. Проверьте Docker и повторите операцию; данные могут быть частично удалены.", nil)
	}
	_ = os.Remove(filepath.Join(m.persistentDir, "delete-intent.json"))
	return persOK(map[string]any{})
}

func (m *postgresManager) persStop(ctx context.Context, token string) pgResult {
	active, bad := m.persActiveSession(token)
	if bad != nil {
		return *bad
	}
	m.persMu.Lock()
	busy := m.persBusy || m.persClosed || m.persActiveQueries > 0
	m.persMu.Unlock()
	if busy {
		return persistentFail(409, "Операция выполняется. Дождитесь завершения SQL-запросов.", nil)
	}
	m.persMu.Lock()
	m.persBusy = true
	m.persMu.Unlock()
	defer func() {
		m.persMu.Lock()
		m.persBusy = false
		wasActive := m.persActive != nil
		m.persMu.Unlock()
		if !wasActive {
			m.persRelease()
		}
	}()
	rec := active.record
	if !m.persStopActive(ctx) {
		return persistentFail(503, "Остановка не подтверждена. Том сохранён; проверьте Docker Desktop и повторите остановку.", map[string]any{"cleanupPending": true})
	}
	intent, corrupt, _ := m.persIntentRead("stop-intent.json", &rec)
	return persOK(map[string]any{"stopRecovery": persStopIntentJSON(intent, corrupt)})
}

func (m *postgresManager) persClose() {
	m.persMu.Lock()
	m.persClosed = true
	m.persMu.Unlock()
	for {
		m.persMu.Lock()
		busy := m.persBusy || m.persActiveQueries > 0
		m.persMu.Unlock()
		if !busy {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	m.persMu.Lock()
	active := m.persActive
	m.persMu.Unlock()
	if active != nil {
		if active.cleanupPending || !m.persStopActive(context.Background()) {
			fmt.Fprintln(os.Stderr, "Остановка постоянной PostgreSQL не подтверждена. Проверьте Docker Desktop.")
		}
	}
	m.persRelease()
}
