package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
)

const pgImage = "postgres:17"
const maxPostgresArchiveBytes = 16 * 1024 * 1024

var (
	pgDockerTokenRe   = regexp.MustCompile(`^pgdocker-[a-f0-9-]{36}$`)
	pgContainerIDRe   = regexp.MustCompile(`^[a-f0-9]{64}$`)
	pgLabOwnedRe      = regexp.MustCompile(`^([a-f0-9]{64}) postgres-lab (academy-pg-[a-f0-9]{24})$`)
	pgLocalEndpointRe = regexp.MustCompile(`^(?:unix://)[^\s?#]+$`)
	pgNpipeRe         = regexp.MustCompile(`(?i)^npipe:///./pipe/[a-z0-9_.-]+$`)
	pgPortRe          = regexp.MustCompile(`^127\.0\.0\.1:(\d{1,5})\s*$`)
)

func randHex(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}

func isPostgresArchive(b []byte) bool {
	return len(b) >= 5 && string(b[:5]) == "PGDMP"
}

func localDockerEndpoint(v string) bool {
	return pgLocalEndpointRe.MatchString(v) || pgNpipeRe.MatchString(v)
}

func pinnedDockerEnv() []string {
	skip := map[string]bool{
		"DOCKER_HOST": true, "DOCKER_CONTEXT": true, "DOCKER_TLS": true,
		"DOCKER_TLS_VERIFY": true, "DOCKER_CERT_PATH": true,
	}
	out := []string{}
	for _, kv := range os.Environ() {
		key := kv
		if i := strings.IndexByte(kv, '='); i >= 0 {
			key = kv[:i]
		}
		if skip[strings.ToUpper(key)] {
			continue
		}
		out = append(out, kv)
	}
	return out
}

type pgResult struct {
	status  int
	body    map[string]any
	archive []byte
}

func pgFail(status int, msg string, extra map[string]any) pgResult {
	body := map[string]any{"ok": false, "error": msg}
	for k, v := range extra {
		body[k] = v
	}
	return pgResult{status: status, body: body}
}

func pgOK(status int, body map[string]any) pgResult {
	out := map[string]any{"ok": true}
	for k, v := range body {
		out[k] = v
	}
	return pgResult{status: status, body: out}
}

func dockerText(ctx context.Context, host string, args []string, timeout time.Duration, maxOutput int) cmdResult {
	full := append([]string{"--host", host}, args...)
	return runCommand(ctx, "docker", full, runOpts{timeout: timeout, maxOutput: maxOutput, env: pinnedDockerEnv()})
}

func dockerTextNoHost(ctx context.Context, args []string, timeout time.Duration, maxOutput int) cmdResult {
	return runCommand(ctx, "docker", args, runOpts{timeout: timeout, maxOutput: maxOutput, env: pinnedDockerEnv()})
}

func cmdGood(r cmdResult) bool {
	return r.code != nil && *r.code == 0 && !r.failed && !r.timedOut && !r.truncated && !r.cancelled
}

// dockerEndpoint mirrors the JS local-endpoint resolution.
func dockerEndpoint(ctx context.Context) (string, bool) {
	if os.Getenv("DOCKER_HOST") != "" && os.Getenv("DOCKER_CONTEXT") != "" {
		return "", false
	}
	host := os.Getenv("DOCKER_HOST")
	if host == "" {
		r := dockerTextNoHost(ctx, []string{"context", "inspect", "--format", `{{(index .Endpoints "docker").Host}}`}, 5*time.Second, 2000)
		if !cmdGood(r) {
			return "", false
		}
		host = trim(r.output)
	}
	if !localDockerEndpoint(host) {
		return "", false
	}
	info := dockerText(ctx, host, []string{"info", "--format", "{{.ServerVersion}}"}, 5*time.Second, 2000)
	if !cmdGood(info) {
		return "", false
	}
	return host, true
}

type pgPreflight struct {
	available   bool
	host        string
	canDownload bool
	message     string
}

func pgPreflightDocker(ctx context.Context) pgPreflight {
	host, ok := dockerEndpoint(ctx)
	if !ok {
		return pgPreflight{available: false, message: "Локальный Docker Desktop недоступен или выбран нелокальный endpoint."}
	}
	img := dockerText(ctx, host, []string{"image", "inspect", pgImage}, 5*time.Second, 2000)
	if cmdGood(img) {
		return pgPreflight{available: true, host: host}
	}
	return pgPreflight{available: false, host: host, canDownload: true, message: "Локальный образ " + pgImage + " не найден."}
}

type transferResult struct {
	code      *int
	output    []byte
	failed    bool
	aborted   bool
	timedOut  bool
	truncated bool
	started   bool
}

// Binary stdout transfer (pg_dump) / stdin transfer (pg_restore), mirroring
// server/docker-postgres-transfer.js.
func runTransfer(ctx context.Context, program string, args []string, input []byte, timeout time.Duration, maxOutput int, env []string) transferResult {
	if ctx.Err() != nil {
		return transferResult{aborted: true}
	}
	if timeout == 0 {
		timeout = 60 * time.Second
	}
	cctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd := exec.CommandContext(cctx, program, args...)
	cmd.Env = env
	prepareProcessGroup(cmd)
	var stdoutBuf bytes.Buffer
	truncated := false
	cmd.Stdout = writerFunc(func(p []byte) {
		if truncated {
			return
		}
		if stdoutBuf.Len()+len(p) > maxOutput {
			truncated = true
			stdoutBuf.Reset()
			return
		}
		stdoutBuf.Write(p)
	})
	cmd.Stderr = ioDiscard{}
	var stdinPipe io.WriteCloser
	var err error
	if input != nil {
		stdinPipe, err = cmd.StdinPipe()
		if err != nil {
			return transferResult{started: false, failed: true}
		}
	}
	if err := cmd.Start(); err != nil {
		return transferResult{started: false, failed: true}
	}
	if stdinPipe != nil {
		go func() {
			_, _ = stdinPipe.Write(input)
			_ = stdinPipe.Close()
		}()
	}
	waitErr := cmd.Wait()
	res := transferResult{started: true, truncated: truncated}
	if !truncated {
		res.output = append([]byte{}, stdoutBuf.Bytes()...)
	}
	if cctx.Err() == context.DeadlineExceeded && ctx.Err() == nil {
		res.timedOut = true
	}
	if ctx.Err() != nil {
		res.aborted = true
	}
	if waitErr != nil {
		if exitErr, ok := waitErr.(*exec.ExitError); ok {
			code := exitErr.ExitCode()
			res.code = &code
		} else if !res.timedOut && !res.aborted {
			res.failed = true
		}
	} else {
		code := 0
		res.code = &code
	}
	return res
}

type ioDiscard struct{}

func (ioDiscard) Write(p []byte) (int, error) { return len(p), nil }

// ---- runner journal (pending.json, compatible with the Node backend) ----

type pgJournalRecord struct {
	Endpoint    string `json:"endpoint"`
	Name        string `json:"name"`
	ContainerID string `json:"containerId,omitempty"`
	Version     int    `json:"version"`
}

type pgJournal struct {
	dir       string
	available bool
	mu        sync.Mutex
	held      bool
	closed    bool
}

func newPGJournal(dir string) *pgJournal {
	j := &pgJournal{dir: dir}
	if dir == "" {
		return j
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return j
	}
	if st, err := os.Lstat(dir); err != nil || !st.IsDir() {
		return j
	}
	j.available = true
	return j
}

func (j *pgJournal) lockPath() string { return filepath.Join(j.dir, ".lease-lock") }
func (j *pgJournal) filePath() string { return filepath.Join(j.dir, "pending.json") }

func (j *pgJournal) acquire() bool {
	if j == nil || !j.available {
		// Mirrors the JS fallback used when the journal is unavailable in
		// :memory: mode (journal stays nil there); here available==false with
		// a directory set means creation failed, so refuse.
		return j == nil || j.dir == ""
	}
	j.mu.Lock()
	defer j.mu.Unlock()
	if j.closed || j.held {
		return false
	}
	if err := os.Mkdir(j.lockPath(), 0o700); err != nil {
		return false
	}
	j.held = true
	return true
}

func (j *pgJournal) release() {
	if j == nil || !j.available {
		return
	}
	j.mu.Lock()
	held := j.held
	j.held = false
	j.mu.Unlock()
	if held {
		_ = os.RemoveAll(j.lockPath())
	}
}

func (j *pgJournal) close() {
	if j == nil {
		return
	}
	j.release()
	j.mu.Lock()
	j.closed = true
	j.mu.Unlock()
}

var pgJournalNameRe = regexp.MustCompile(`^academy-pg-[0-9a-f]{24}$`)

// read returns (record, invalid). record==nil && !invalid means no journal.
func (j *pgJournal) read() (*pgJournalRecord, bool) {
	if j == nil || !j.available {
		return nil, true
	}
	st, err := os.Lstat(j.filePath())
	if err != nil {
		if os.IsNotExist(err) {
			return nil, false
		}
		return nil, true
	}
	if !st.Mode().IsRegular() || st.Mode()&os.ModeSymlink != 0 || st.Size() > 4096 {
		return nil, true
	}
	raw, err := os.ReadFile(j.filePath())
	if err != nil || len(raw) > 4096 {
		return nil, true
	}
	var data map[string]any
	if json.Unmarshal(raw, &data) != nil || data == nil {
		return nil, true
	}
	name, _ := data["name"].(string)
	endpoint, _ := data["endpoint"].(string)
	if !pgJournalNameRe.MatchString(name) || !localDockerEndpoint(endpoint) {
		return nil, true
	}
	keys := make([]string, 0, len(data))
	for k := range data {
		keys = append(keys, k)
	}
	joined := strings.Join(sortedStrings(keys), ",")
	rec := &pgJournalRecord{Endpoint: endpoint, Name: name}
	switch {
	case data["version"] == float64(1) && joined == "endpoint,name,version":
		rec.Version = 1
	case data["version"] == float64(2) && joined == "containerId,endpoint,name,version":
		cid, _ := data["containerId"].(string)
		if !pgContainerIDRe.MatchString(cid) {
			return nil, true
		}
		rec.ContainerID = cid
		rec.Version = 2
	default:
		return nil, true
	}
	return rec, false
}

func (j *pgJournal) assertCurrent(expected *pgJournalRecord) bool {
	j.mu.Lock()
	held := j.held
	j.mu.Unlock()
	if !held {
		return false
	}
	actual, invalid := j.read()
	if invalid || actual == nil || expected == nil {
		return false
	}
	return actual.Endpoint == expected.Endpoint && actual.Name == expected.Name && actual.ContainerID == expected.ContainerID
}

func (j *pgJournal) start(endpoint, name string) error {
	j.mu.Lock()
	held := j.held
	j.mu.Unlock()
	if !held || !j.available || !pgJournalNameRe.MatchString(name) || !localDockerEndpoint(endpoint) {
		return fmt.Errorf("нельзя зарегистрировать запуск")
	}
	f, err := os.OpenFile(j.filePath(), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	raw, _ := json.Marshal(map[string]any{"version": 1, "endpoint": endpoint, "name": name})
	if _, err := f.Write(raw); err != nil {
		f.Close()
		return err
	}
	if err := f.Sync(); err != nil {
		f.Close()
		return err
	}
	return f.Close()
}

func (j *pgJournal) bindContainer(endpoint, name, containerID string) error {
	j.mu.Lock()
	held := j.held
	j.mu.Unlock()
	if !held || !j.available || !localDockerEndpoint(endpoint) || !pgJournalNameRe.MatchString(name) || !pgContainerIDRe.MatchString(containerID) {
		return fmt.Errorf("нельзя сохранить ID контейнера")
	}
	current, invalid := j.read()
	if invalid || current == nil || current.Endpoint != endpoint || current.Name != name {
		return fmt.Errorf("журнал контейнера изменился")
	}
	if current.ContainerID == containerID {
		return nil
	}
	if current.ContainerID != "" {
		return fmt.Errorf("журнал контейнера изменился")
	}
	tmp := filepath.Join(j.dir, ".pending-"+newUUID()+".part")
	raw, _ := json.Marshal(map[string]any{"version": 2, "endpoint": endpoint, "name": name, "containerId": containerID})
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, j.filePath()); err != nil {
		os.Remove(tmp)
		return err
	}
	saved, invalid := j.read()
	if invalid || saved == nil || saved.ContainerID != containerID {
		return fmt.Errorf("запись ID контейнера не подтверждена")
	}
	return nil
}

func (j *pgJournal) clear(expected *pgJournalRecord) error {
	j.mu.Lock()
	held := j.held
	j.mu.Unlock()
	if !held {
		return fmt.Errorf("нет блокировки")
	}
	if expected != nil && !j.assertCurrent(expected) {
		return fmt.Errorf("журнал изменился")
	}
	return os.Remove(j.filePath())
}

func sortedStrings(in []string) []string {
	out := append([]string{}, in...)
	for i := 1; i < len(out); i++ {
		for k := i; k > 0 && out[k] < out[k-1]; k-- {
			out[k], out[k-1] = out[k-1], out[k]
		}
	}
	return out
}

// ---- Docker SQL slots over pgx ----

type pgSlot struct {
	conn *pgx.Conn
	busy bool
}

type dockerSQL struct {
	port     int
	password string
	database string
	mu       sync.Mutex
	slots    map[string]*pgSlot
	closed   bool
}

func newDockerSQL(port int, password, database string) *dockerSQL {
	if database == "" {
		database = "academy"
	}
	return &dockerSQL{
		port: port, password: password, database: database,
		slots: map[string]*pgSlot{"A": {}, "B": {}},
	}
}

func (s *dockerSQL) destroyLocked(slot *pgSlot) {
	if slot.conn != nil {
		conn := slot.conn
		slot.conn = nil
		go func() { _ = conn.Close(context.Background()) }()
	}
}

func (s *dockerSQL) ensureConn(ctx context.Context, slot *pgSlot) error {
	if slot.conn != nil {
		return nil
	}
	cfg, err := pgx.ParseConfig(fmt.Sprintf("host=127.0.0.1 port=%d user=academy password=%s dbname=%s", s.port, s.password, s.database))
	if err != nil {
		return err
	}
	cfg.ConnectTimeout = 5 * time.Second
	cfg.DefaultQueryExecMode = pgx.QueryExecModeSimpleProtocol
	conn, err := pgx.ConnectConfig(ctx, cfg)
	if err != nil {
		return err
	}
	slot.conn = conn
	return nil
}

func pgCellValue(v any) (any, bool) {
	// returns (value, truncated)
	if v == nil {
		return nil, false
	}
	switch x := v.(type) {
	case bool:
		return x, false
	case int64:
		return x, false
	case int32:
		return int64(x), false
	case int16:
		return int64(x), false
	case int:
		return int64(x), false
	case uint64:
		return x, false
	case float64:
		if x == float64(int64(x)) && x >= -9e15 && x <= 9e15 {
			return x, false
		}
		return x, false
	case float32:
		return float64(x), false
	case []byte:
		return fmt.Sprintf("[байты: %d]", len(x)), false
	case time.Time:
		if x.IsZero() {
			return "Invalid Date", false
		}
		return isoFormat(x), false
	case pgtype.Numeric:
		return numericString(x), false
	case string:
		return truncateCellText(x)
	default:
		var text string
		if st, ok := v.(fmt.Stringer); ok {
			text = st.String()
		} else {
			text = marshalJSON(v)
		}
		return truncateCellText(text)
	}
}

func truncateCellText(text string) (any, bool) {
	runes := []rune(text)
	if len(runes) <= 4096 {
		return text, false
	}
	return string(runes[:4096]) + "…", true
}

func pgErrCode(err error) string {
	var pe *pgconn.PgError
	if errors.As(err, &pe) {
		return pe.Code
	}
	return ""
}

func isPGDatabaseError(err error) bool {
	var pe *pgconn.PgError
	if !errors.As(err, &pe) {
		return false
	}
	if !regexp.MustCompile(`^[0-9A-Z]{5}$`).MatchString(pe.Code) {
		return false
	}
	if strings.HasPrefix(pe.Code, "08") {
		return false
	}
	if pe.Severity == "FATAL" || pe.Severity == "PANIC" {
		return false
	}
	return true
}

func (s *dockerSQL) run(ctx context.Context, name, text string) pgResult {
	s.mu.Lock()
	slot, ok := s.slots[name]
	if s.closed {
		s.mu.Unlock()
		return pgFail(409, "SQL-подключения закрыты; завершите или повторите удаление контейнера.", nil)
	}
	if !ok {
		s.mu.Unlock()
		return pgFail(400, "Выберите подключение A или B.", nil)
	}
	if trim(text) == "" || len(text) > 10000 {
		s.mu.Unlock()
		return pgFail(400, "Введите SQL длиной не более 10 000 символов.", nil)
	}
	if slot.busy {
		s.mu.Unlock()
		return pgFail(409, "Подключение уже выполняет запрос.", nil)
	}
	if ctx.Err() != nil {
		s.mu.Unlock()
		return pgFail(400, "Запрос отменён до выполнения.", nil)
	}
	slot.busy = true
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		slot.busy = false
		s.mu.Unlock()
	}()

	qctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()

	s.mu.Lock()
	err := s.ensureConn(qctx, slot)
	s.mu.Unlock()
	if err != nil {
		s.mu.Lock()
		s.destroyLocked(slot)
		s.mu.Unlock()
		return s.classifyErr(ctx, qctx, err, slot)
	}

	s.mu.Lock()
	conn := slot.conn
	s.mu.Unlock()
	if conn == nil {
		return pgFail(503, "Соединение потеряно. Результат запроса может быть неизвестен; сервер отменит незавершённую транзакцию после обнаружения разрыва.", map[string]any{"connectionReset": true})
	}

	rows, err := conn.Query(qctx, text)
	if err != nil {
		return s.classifyErr(ctx, qctx, err, slot)
	}
	defer rows.Close()

	columns := []string{}
	columnsTruncated := false
	outRows := []any{}
	bytesUsed := 0
	truncated := false
	cellsTruncated := false
	rowCount := 0
	for rows.Next() {
		if len(columns) == 0 {
			if fds := rows.FieldDescriptions(); len(fds) > 50 {
				columnsTruncated = true
			}
			for i, fd := range rows.FieldDescriptions() {
				if i >= 50 {
					break
				}
				name := fd.Name
				r := []rune(name)
				if len(r) > 4096 {
					name = string(r[:4096])
				}
				columns = append(columns, name)
			}
		}
		vals, err := rows.Values()
		if err != nil {
			return s.classifyErr(ctx, qctx, err, slot)
		}
		rowCount++
		if rowCount > 200 {
			truncated = true
			continue
		}
		cells := make([]any, 0, 50)
		for i, v := range vals {
			if i >= 50 {
				break
			}
			cv, trunc := pgCellValue(v)
			if trunc {
				cellsTruncated = true
			}
			cells = append(cells, cv)
		}
		size := len(marshalJSON(cells))
		if bytesUsed+size > 256*1024 {
			truncated = true
			continue
		}
		bytesUsed += size
		outRows = append(outRows, cells)
	}
	if err := rows.Err(); err != nil {
		return s.classifyErr(ctx, qctx, err, slot)
	}
	tag := rows.CommandTag().String()
	commandWord := ""
	if fields := strings.Fields(tag); len(fields) > 0 {
		commandWord = fields[0]
	}
	if len(columns) == 0 {
		if fds := rows.FieldDescriptions(); len(fds) > 50 {
			columnsTruncated = true
		}
		for _, fd := range rows.FieldDescriptions() {
			if len(columns) >= 50 {
				break
			}
			columns = append(columns, fd.Name)
		}
	}
	affected := rows.CommandTag().RowsAffected()
	sets := []map[string]any{{
		"command": commandWord, "columns": columns, "rows": outRows, "affectedRows": affected,
	}}
	body := map[string]any{
		"ok": true, "sets": sets, "truncated": truncated,
		"cellsTruncated": cellsTruncated, "columnsTruncated": columnsTruncated,
	}
	return pgResult{status: 200, body: body}
}

func (s *dockerSQL) classifyErr(ctx, qctx context.Context, err error, slot *pgSlot) pgResult {
	if qctx.Err() == context.DeadlineExceeded && ctx.Err() == nil {
		s.mu.Lock()
		s.destroyLocked(slot)
		s.mu.Unlock()
		return pgFail(504, "Превышено время запроса. Соединение закрыто; результат мог измениться, а незавершённая транзакция будет отменена после обнаружения разрыва сервером.", map[string]any{"connectionReset": true})
	}
	if ctx.Err() != nil {
		s.mu.Lock()
		s.destroyLocked(slot)
		s.mu.Unlock()
		return pgFail(499, "Запрос отменён. Соединение закрыто; результат мог измениться, а незавершённая транзакция будет отменена после обнаружения разрыва сервером.", map[string]any{"connectionReset": true})
	}
	if isPGDatabaseError(err) {
		msg := err.Error()
		var pe *pgconn.PgError
		if errors.As(err, &pe) && pe.Message != "" {
			msg = pe.Message
		}
		return pgFail(400, truncateRunes(msg, 1000)+" Проверьте состояние транзакции и ранее выполненных команд.", nil)
	}
	s.mu.Lock()
	s.destroyLocked(slot)
	s.mu.Unlock()
	return pgFail(503, "Соединение потеряно. Результат запроса может быть неизвестен; сервер отменит незавершённую транзакцию после обнаружения разрыва.", map[string]any{"connectionReset": true})
}

func (s *dockerSQL) reset(name string) pgResult {
	s.mu.Lock()
	defer s.mu.Unlock()
	slot, ok := s.slots[name]
	if !ok {
		return pgFail(400, "Выберите подключение A или B.", nil)
	}
	s.destroyLocked(slot)
	return pgOK(200, map[string]any{"connectionReset": true})
}

func (s *dockerSQL) close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.closed = true
	for _, slot := range s.slots {
		s.destroyLocked(slot)
	}
}

// ---- docker lab ----

type labSession struct {
	host, name, token, password, containerID string
	port                                     int
	sql                                      *dockerSQL
	cleanupPending, restoreUncertain         bool
}

func (m *postgresManager) labVerify(token string) *labSessionState {
	m.labMu.Lock()
	defer m.labMu.Unlock()
	return &labSessionState{
		current: m.labCurrent, busy: m.labBusy, closed: m.labClosed, activeQueries: m.labActiveQueries,
	}
}

type labSessionState struct {
	current       *labSession
	busy          bool
	closed        bool
	activeQueries int
}

func (st *labSessionState) verify(token string) *pgResult {
	if !pgDockerTokenRe.MatchString(token) {
		r := pgFail(400, "Некорректный идентификатор сессии.", nil)
		return &r
	}
	if st.current == nil {
		r := pgFail(410, "Сессия отсутствует.", map[string]any{"sessionEnded": true})
		return &r
	}
	if st.current.token != token {
		r := pgFail(409, "Активна другая сессия.", nil)
		return &r
	}
	return nil
}

func (m *postgresManager) labAbsent(ctx context.Context, host, name string) bool {
	r := dockerText(ctx, host, []string{"ps", "-a", "--filter", "name=^/" + name + "$", "--format", "{{.Names}}"}, 5*time.Second, 2000)
	return cmdGood(r) && trim(r.output) == ""
}

func (m *postgresManager) labAbsentID(ctx context.Context, host, id string) bool {
	r := dockerText(ctx, host, []string{"ps", "-a", "--no-trunc", "--filter", "id=" + id, "--format", "{{.ID}}"}, 5*time.Second, 2000)
	return cmdGood(r) && trim(r.output) == ""
}

// removeOwned returns (ok, foreign).
func (m *postgresManager) labRemoveOwned(ctx context.Context, host, name, knownID string, assertFn func() bool) (bool, bool) {
	target := name
	if knownID != "" {
		target = knownID
	}
	inspect := dockerText(ctx, host, []string{"inspect", "--format", `{{.Id}} {{index .Config.Labels "academy.component"}} {{index .Config.Labels "academy.session"}}`, target}, 5*time.Second, 1000)
	if cmdGood(inspect) {
		match := pgLabOwnedRe.FindStringSubmatch(trim(inspect.output))
		if match == nil || match[2] != name || (knownID != "" && match[1] != knownID) {
			return false, true
		}
		if assertFn != nil && !assertFn() {
			return false, false
		}
		removed := dockerText(ctx, host, []string{"rm", "-f", match[1]}, 15*time.Second, 2000)
		if cmdGood(removed) {
			return true, false
		}
		return m.labAbsentID(ctx, host, match[1]), false
	}
	if knownID != "" {
		return m.labAbsentID(ctx, host, knownID), false
	}
	return m.labAbsent(ctx, host, name), false
}

func (m *postgresManager) labRemoveSession(ctx context.Context, s *labSession) bool {
	s.cleanupPending = true
	var record *pgJournalRecord
	if m.labJournal != nil && m.labJournal.available {
		rec, invalid := m.labJournal.read()
		if invalid {
			return false
		}
		record = rec
		if record == nil || record.Endpoint != s.host || record.Name != s.name || (record.ContainerID != "" && s.containerID != "" && record.ContainerID != s.containerID) {
			return false
		}
	}
	ok, _ := m.labRemoveOwned(ctx, s.host, s.name, s.containerID, func() bool {
		if m.labJournal == nil || !m.labJournal.available {
			return true
		}
		return m.labJournal.assertCurrent(record)
	})
	if !ok {
		return false
	}
	if m.labJournal != nil && m.labJournal.available {
		if err := m.labJournal.clear(record); err != nil {
			return false
		}
	}
	m.labMu.Lock()
	if m.labCurrent == s {
		m.labCurrent = nil
	}
	m.labMu.Unlock()
	if m.labJournal != nil {
		m.labJournal.release()
	}
	return true
}

func labRecoveryBody(msg string) map[string]any {
	return map[string]any{"available": false, "recoveryPending": true, "message": msg}
}

func (m *postgresManager) labStatus(ctx context.Context) pgResult {
	st := m.labVerify("")
	if st.current == nil && m.labJournal != nil && m.labJournal.available {
		record, invalid := m.labJournal.read()
		if invalid {
			body := labRecoveryBody("Журнал временной базы повреждён. Проверьте Docker и папку данных вручную.")
			body["busy"] = st.busy
			body["sessionActive"] = false
			return pgResult{status: 200, body: body}
		}
		if record != nil {
			body := labRecoveryBody("Найдена незавершённая временная база. Её удаление уничтожит временные данные. Проверьте Docker и подтвердите очистку.")
			if record.ContainerID == "" {
				body["identityUnbound"] = true
				body["message"] = "Журнал не содержит ID контейнера. Переименованный контейнер может остаться незамеченным; проверьте Docker Desktop вручную перед очисткой."
			}
			body["busy"] = st.busy
			body["sessionActive"] = false
			return pgResult{status: 200, body: body}
		}
	}
	ready := pgPreflightDocker(ctx)
	body := map[string]any{"available": ready.available}
	if ready.host != "" {
		// JS strips host from public state
	}
	body["image"] = pgImage
	if ready.canDownload {
		body["canDownload"] = true
	}
	if ready.message != "" {
		body["message"] = ready.message
	}
	body["busy"] = st.busy
	body["sessionActive"] = st.current != nil
	return pgResult{status: 200, body: body}
}

func (m *postgresManager) labRecover(ctx context.Context, confirmed any) pgResult {
	if confirmed != true {
		return pgFail(400, "Подтвердите удаление незавершённой временной базы.", nil)
	}
	m.labMu.Lock()
	if m.labClosed || m.labBusy || m.labCurrent != nil {
		m.labMu.Unlock()
		return pgFail(409, "Лаборатория занята; завершите текущую сессию.", nil)
	}
	m.labMu.Unlock()
	if m.labJournal == nil || !m.labJournal.available {
		if m.labJournal != nil && m.labJournal.dir != "" {
			return pgFail(409, "Журнал восстановления недоступен.", nil)
		}
		// No journal (memory/in-memory data dir): nothing to recover.
		return pgOK(200, map[string]any{})
	}
	if !m.labJournal.acquire() {
		return pgFail(409, "Лаборатория занята другим экземпляром или блокировка недоступна.", map[string]any{"recoveryPending": true})
	}
	m.labMu.Lock()
	m.labBusy = true
	m.labMu.Unlock()
	defer func() {
		m.labJournal.release()
		m.labMu.Lock()
		m.labBusy = false
		m.labMu.Unlock()
	}()
	record, invalid := m.labJournal.read()
	if invalid {
		return pgFail(503, "Журнал повреждён. Проверьте Docker и папку данных вручную.", map[string]any{"recoveryPending": true})
	}
	if record == nil {
		return pgOK(200, map[string]any{})
	}
	ok, foreign := m.labRemoveOwned(ctx, record.Endpoint, record.Name, record.ContainerID, func() bool {
		return m.labJournal.assertCurrent(record)
	})
	if foreign {
		return pgFail(409, "Принадлежность контейнера не подтверждена. Ничего не удалено; проверьте Docker вручную.", map[string]any{"recoveryPending": true})
	}
	if !ok {
		return pgFail(503, "Удаление контейнера не подтверждено.", map[string]any{"recoveryPending": true})
	}
	if err := m.labJournal.clear(record); err != nil {
		return pgFail(503, "Очистка не подтверждена. Проверьте Docker и повторите.", map[string]any{"recoveryPending": true})
	}
	return pgOK(200, map[string]any{})
}

func (m *postgresManager) labPrepare(ctx context.Context, confirmed any) pgResult {
	if confirmed != true {
		return pgFail(400, "Подтвердите загрузку образа.", nil)
	}
	m.labMu.Lock()
	if m.labClosed || m.labBusy || m.labCurrent != nil {
		m.labMu.Unlock()
		return pgFail(409, "Лаборатория занята.", nil)
	}
	m.labMu.Unlock()
	if !m.labJournalAcquire() {
		return pgFail(409, "Лаборатория занята другим экземпляром.", nil)
	}
	m.labMu.Lock()
	m.labBusy = true
	m.labMu.Unlock()
	defer func() {
		m.labJournalRelease()
		m.labMu.Lock()
		m.labBusy = false
		m.labMu.Unlock()
	}()
	if m.labJournal != nil && m.labJournal.available {
		record, invalid := m.labJournal.read()
		if invalid || record != nil {
			return pgFail(409, "Сначала проверьте и очистите незавершённую базу.", map[string]any{"recoveryPending": true})
		}
	}
	ready := pgPreflightDocker(ctx)
	if ready.available {
		return pgOK(200, map[string]any{"image": pgImage})
	}
	if !ready.canDownload {
		return pgFail(503, ready.message, nil)
	}
	pull := dockerText(ctx, ready.host, []string{"pull", pgImage}, 600*time.Second, 5000)
	if !cmdGood(pull) {
		return pgFail(503, "Не удалось загрузить образ PostgreSQL.", nil)
	}
	verified := pgPreflightDocker(ctx)
	if !verified.available {
		return pgFail(503, "Образ не найден после загрузки.", nil)
	}
	return pgOK(200, map[string]any{"image": pgImage})
}

func (m *postgresManager) labJournalAcquire() bool {
	if m.labJournal == nil {
		return true
	}
	if m.labJournal.dir == "" {
		return true
	}
	return m.labJournal.acquire()
}

func (m *postgresManager) labJournalRelease() {
	if m.labJournal != nil && m.labJournal.dir != "" {
		m.labJournal.release()
	}
}

func (m *postgresManager) labStart(ctx context.Context, confirmed any) pgResult {
	if confirmed != true {
		return pgFail(400, "Подтвердите запуск временной базы.", nil)
	}
	m.labMu.Lock()
	if m.labClosed {
		m.labMu.Unlock()
		return pgFail(503, "Приложение завершает работу.", nil)
	}
	if m.labBusy || m.labCurrent != nil {
		m.labMu.Unlock()
		return pgFail(409, "Лаборатория занята.", nil)
	}
	m.labMu.Unlock()
	if ctx.Err() != nil {
		return pgFail(400, "Запуск отменён.", nil)
	}
	if !m.labJournalAcquire() {
		return pgFail(409, "Лаборатория занята другим экземпляром или блокировка недоступна.", nil)
	}
	m.labMu.Lock()
	m.labBusy = true
	m.labMu.Unlock()
	var s *labSession
	defer func() {
		m.labMu.Lock()
		if m.labCurrent == nil {
			m.labMu.Unlock()
			m.labJournalRelease()
		} else {
			m.labMu.Unlock()
		}
		m.labMu.Lock()
		m.labBusy = false
		m.labMu.Unlock()
	}()
	if m.labJournal != nil && m.labJournal.available {
		record, invalid := m.labJournal.read()
		if invalid || record != nil {
			return pgFail(409, "Сначала проверьте и очистите незавершённую базу.", map[string]any{"recoveryPending": true})
		}
	}
	ready := pgPreflightDocker(ctx)
	if !ready.available {
		extra := map[string]any{}
		if ready.canDownload {
			extra["canDownload"] = true
		}
		return pgFail(503, ready.message, extra)
	}
	if ctx.Err() != nil {
		return pgFail(400, "Запуск отменён.", nil)
	}
	s = &labSession{
		host:     ready.host,
		name:     "academy-pg-" + randHex(12),
		token:    "pgdocker-" + newUUID(),
		password: randHex(24),
	}
	if m.labJournal != nil && m.labJournal.available {
		if err := m.labJournal.start(s.host, s.name); err != nil {
			s.cleanupPending = true
			m.labMu.Lock()
			m.labCurrent = s
			m.labMu.Unlock()
			return pgFail(503, "Не удалось сохранить ID контейнера в журнале. Проверьте Docker Desktop и повторите очистку.", map[string]any{"cleanupPending": true, "session": s.token})
		}
	}
	m.labMu.Lock()
	m.labCurrent = s
	m.labMu.Unlock()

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
			return pgFail(503, "Не удалось сохранить ID контейнера в журнале. Проверьте Docker Desktop и повторите очистку.", map[string]any{"cleanupPending": true, "session": s.token})
		}
	}
	if !cmdGood(started) || ctx.Err() != nil {
		removed := m.labRemoveSession(ctx, s)
		extra := map[string]any{"cleanupPending": !removed}
		if !removed {
			extra["session"] = s.token
		}
		msg := "Контейнер не запущен или запуск отменён."
		if !removed {
			msg = "Не удалось подтвердить удаление контейнера; проверьте Docker Desktop."
		}
		return pgFail(503, msg, extra)
	}
	if s.containerID == "" {
		s.cleanupPending = true
		return pgFail(503, "Docker не вернул однозначный ID контейнера. Проверьте Docker Desktop и повторите очистку.", map[string]any{"cleanupPending": true, "session": s.token})
	}
	ownership := dockerText(ctx, s.host, []string{"inspect", "--format", `{{.Id}} {{index .Config.Labels "academy.component"}} {{index .Config.Labels "academy.session"}}`, s.containerID}, 5*time.Second, 1000)
	owned := pgLabOwnedRe.FindStringSubmatch(trim(ownership.output))
	if !cmdGood(ownership) || owned == nil || owned[1] != s.containerID || owned[2] != s.name {
		s.cleanupPending = true
		return pgFail(503, "Не подтверждена принадлежность контейнера. Проверьте Docker Desktop и повторите очистку.", map[string]any{"cleanupPending": true, "session": s.token})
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
		removed := m.labRemoveSession(ctx, s)
		extra := map[string]any{"cleanupPending": !removed}
		if !removed {
			extra["session"] = s.token
		}
		msg := "PostgreSQL не готов или запуск отменён; контейнер удалён."
		if !removed {
			msg = "Не удалось подтвердить удаление контейнера; проверьте Docker Desktop."
		}
		return pgFail(503, msg, extra)
	}
	s.port = port
	s.sql = newDockerSQL(port, s.password, "academy")
	return pgOK(201, map[string]any{"session": s.token, "host": "127.0.0.1", "port": port, "user": "academy", "database": "academy", "password": s.password})
}

func (m *postgresManager) labSessionInfo(ctx context.Context, token string) pgResult {
	st := m.labVerify(token)
	if r := st.verify(token); r != nil {
		return *r
	}
	s := st.current
	if st.busy {
		return pgFail(409, "Операция выполняется.", nil)
	}
	if s.cleanupPending {
		return pgOK(200, map[string]any{"cleanupPending": true})
	}
	m.labMu.Lock()
	m.labBusy = true
	m.labMu.Unlock()
	defer func() {
		m.labMu.Lock()
		m.labBusy = false
		m.labMu.Unlock()
	}()
	check := dockerText(ctx, s.host, []string{"inspect", "--format", "{{.State.Running}}", s.containerID}, 5*time.Second, 1000)
	if !cmdGood(check) {
		return pgFail(503, "Не удалось проверить контейнер; состояние базы неизвестно.", nil)
	}
	if trim(check.output) != "true" {
		return pgFail(503, "Контейнер остановлен. Завершите сессию для очистки.", nil)
	}
	body := map[string]any{"host": "127.0.0.1", "port": s.port, "user": "academy", "database": "academy", "password": s.password}
	if s.restoreUncertain {
		body["restoreUncertain"] = true
	}
	return pgOK(200, body)
}

func (m *postgresManager) labQuery(ctx context.Context, token, slot, query string) pgResult {
	st := m.labVerify(token)
	if r := st.verify(token); r != nil {
		return *r
	}
	s := st.current
	if s.cleanupPending {
		return pgFail(409, "Очистка не подтверждена. Проверьте Docker Desktop и повторите удаление.", map[string]any{"cleanupPending": true})
	}
	if st.closed || st.busy || s.sql == nil || s.restoreUncertain {
		return pgFail(409, "База недоступна во время операции или после прерванного восстановления.", nil)
	}
	m.labMu.Lock()
	m.labActiveQueries++
	m.labMu.Unlock()
	defer func() {
		m.labMu.Lock()
		m.labActiveQueries--
		m.labMu.Unlock()
	}()
	return s.sql.run(ctx, slot, query)
}

func (m *postgresManager) labReset(token, slot string) pgResult {
	st := m.labVerify(token)
	if r := st.verify(token); r != nil {
		return *r
	}
	s := st.current
	if s.cleanupPending {
		return pgFail(409, "Очистка не подтверждена. Проверьте Docker Desktop и повторите удаление.", map[string]any{"cleanupPending": true})
	}
	if st.closed || st.busy || s.sql == nil || s.restoreUncertain {
		return pgFail(409, "База недоступна во время операции или после прерванного восстановления.", nil)
	}
	return s.sql.reset(slot)
}

func (m *postgresManager) labArchive(ctx context.Context, token string) pgResult {
	st := m.labVerify(token)
	if r := st.verify(token); r != nil {
		return *r
	}
	s := st.current
	if s.cleanupPending {
		return pgFail(409, "Очистка не подтверждена. Проверьте Docker Desktop и повторите удаление.", map[string]any{"cleanupPending": true})
	}
	if st.closed || st.busy || st.activeQueries > 0 || s.sql == nil || s.restoreUncertain {
		return pgFail(409, "База занята или недоступна. Дождитесь завершения SQL-запросов.", nil)
	}
	if ctx.Err() != nil {
		return pgFail(400, "Экспорт отменён.", nil)
	}
	m.labMu.Lock()
	m.labBusy = true
	m.labMu.Unlock()
	defer func() {
		m.labMu.Lock()
		m.labBusy = false
		m.labMu.Unlock()
	}()
	args := []string{"--host", s.host, "exec", "--env", "PGPASSWORD=" + s.password, s.containerID,
		"pg_dump", "--host=127.0.0.1", "--username=academy", "--dbname=academy", "--format=custom", "--no-owner", "--no-acl"}
	r := runTransfer(ctx, "docker", args, nil, 60*time.Second, maxPostgresArchiveBytes, pinnedDockerEnv())
	if r.code == nil || *r.code != 0 || r.failed || r.aborted || r.timedOut || r.truncated || !isPostgresArchive(r.output) {
		msg := "Экспорт не завершён. Архив не сохранён."
		if r.truncated {
			msg = "Архив превышает 16 МиБ и не сохранён."
		}
		return pgFail(503, msg, nil)
	}
	return pgResult{status: 200, archive: r.output}
}

func (m *postgresManager) labRestore(ctx context.Context, token string, archive []byte, confirmed any) pgResult {
	st := m.labVerify(token)
	if r := st.verify(token); r != nil {
		return *r
	}
	s := st.current
	if s.cleanupPending {
		return pgFail(409, "Очистка не подтверждена. Проверьте Docker Desktop и повторите удаление.", map[string]any{"cleanupPending": true})
	}
	if confirmed != true {
		return pgFail(400, "Подтвердите восстановление.", nil)
	}
	if !isPostgresArchive(archive) || len(archive) > maxPostgresArchiveBytes {
		return pgFail(400, "Ожидается архив PostgreSQL custom до 16 МиБ.", nil)
	}
	if st.closed || st.busy || st.activeQueries > 0 || s.sql == nil || s.restoreUncertain {
		return pgFail(409, "База занята или недоступна. Дождитесь завершения SQL-запросов.", nil)
	}
	if ctx.Err() != nil {
		return pgFail(400, "Восстановление отменено до запуска.", nil)
	}
	m.labMu.Lock()
	m.labBusy = true
	m.labMu.Unlock()
	defer func() {
		m.labMu.Lock()
		m.labBusy = false
		m.labMu.Unlock()
	}()
	s.sql.close()
	args := []string{"--host", s.host, "exec", "-i", "--env", "PGPASSWORD=" + s.password, s.containerID,
		"pg_restore", "--host=127.0.0.1", "--username=academy", "--dbname=academy", "--exit-on-error", "--single-transaction", "--no-owner", "--no-acl"}
	r := runTransfer(ctx, "docker", args, archive, 60*time.Second, 65536, pinnedDockerEnv())
	failed := r.code == nil || *r.code != 0 || r.failed || r.aborted || r.timedOut || r.truncated
	if failed {
		if r.started {
			s.restoreUncertain = true
			return pgFail(503, "Результат восстановления неизвестен. Удалите контейнер и создайте новую базу; не продолжайте работу в этой сессии.", map[string]any{"restoreUncertain": true})
		}
		s.sql = newDockerSQL(s.port, s.password, "academy")
		return pgFail(503, "Восстановление не запущено.", nil)
	}
	s.sql = newDockerSQL(s.port, s.password, "academy")
	return pgOK(200, map[string]any{})
}

func (m *postgresManager) labStop(ctx context.Context, token string) pgResult {
	st := m.labVerify(token)
	if r := st.verify(token); r != nil {
		return *r
	}
	if st.busy || st.activeQueries > 0 {
		return pgFail(409, "Операция или SQL-запрос выполняется.", nil)
	}
	m.labMu.Lock()
	m.labBusy = true
	m.labMu.Unlock()
	defer func() {
		m.labMu.Lock()
		m.labBusy = false
		m.labMu.Unlock()
	}()
	s := st.current
	if s.sql != nil {
		s.sql.close()
	}
	if m.labRemoveSession(ctx, s) {
		return pgOK(200, map[string]any{})
	}
	return pgFail(503, "Не удалось подтвердить удаление контейнера. Проверьте Docker Desktop, затем повторите попытку.", map[string]any{"cleanupPending": true})
}

func (m *postgresManager) labClose() {
	m.labMu.Lock()
	m.labClosed = true
	m.labMu.Unlock()
	for {
		m.labMu.Lock()
		busy := m.labBusy || m.labActiveQueries > 0
		m.labMu.Unlock()
		if !busy {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	m.labMu.Lock()
	cur := m.labCurrent
	m.labMu.Unlock()
	if cur != nil {
		if cur.sql != nil {
			cur.sql.close()
		}
		ctx := context.Background()
		if !m.labRemoveSession(ctx, cur) {
			fmt.Fprintln(os.Stderr, "Не удалось удалить контейнер PostgreSQL лаборатории. Проверьте Docker Desktop.")
		}
	}
	if m.labJournal != nil {
		m.labJournal.release()
		m.labJournal.close()
	}
}
