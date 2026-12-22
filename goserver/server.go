package main

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

type app struct {
	db             *sql.DB
	dbPath         string
	dataDir        string
	ct             *content
	runner         *localGoRunner
	healthIdentity string
	onShutdown     func()
	firstSetupPath string
	existed        bool

	mu               sync.Mutex
	cond             *sync.Cond
	activeRequests   int
	backupImportBusy bool
	draining         bool
	shutdownQueued   bool
	zipImportBusy    bool
	depBusy          bool

	pg *postgresManager
}

func newApp(dbPath, dataDir string, ct *content, healthIdentity string, onShutdown func()) (*app, error) {
	existed := false
	if dbPath != ":memory:" {
		if _, err := os.Stat(dbPath); err == nil {
			existed = true
		}
	}
	db, err := openStore(dbPath, dataDir)
	if err != nil {
		return nil, err
	}
	a := &app{
		db: db, dbPath: dbPath, dataDir: dataDir, ct: ct,
		healthIdentity: healthIdentity, onShutdown: onShutdown, existed: existed,
	}
	a.cond = sync.NewCond(&a.mu)
	if dataDir != "" && dbPath != ":memory:" {
		a.firstSetupPath = filepath.Join(dataDir, "academy-setup.json")
	}
	enabled := os.Getenv("ACADEMY_DISABLE_GO_RUNNER") != "1" && os.Getenv("ACADEMY_DISABLE_DOCKER_RUNNER") != "1"
	cacheDir := ""
	if dataDir != "" {
		cacheDir = filepath.Join(dataDir, "runner-cache")
	}
	a.runner = newLocalGoRunner(ct, enabled, cacheDir)
	a.pg = newPostgresManager(dataDir)
	return a, nil
}

func (a *app) generation() string {
	var v string
	_ = a.db.QueryRow(`SELECT value FROM academy_generation WHERE id=1`).Scan(&v)
	return v
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeJSONRaw(w http.ResponseWriter, status int, raw string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)
	_, _ = io.WriteString(w, raw)
}

var loopbackHostRe = regexp.MustCompile(`^(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$`)
var loopbackPortRe = regexp.MustCompile(`^127\.0\.0\.1:\d+$`)

func (a *app) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	host := r.Host
	if !loopbackHostRe.MatchString(host) {
		writeJSON(w, 403, map[string]any{"error": "Допускаются только локальные адреса"})
		return
	}
	p := r.URL.Path
	isImport := r.Method == http.MethodPost && p == "/api/backup/import"
	coordinated := strings.HasPrefix(p, "/api/") && p != "/api/health" && p != "/api/application/shutdown"

	// Lesson assets and health bypass coordination like in the JS server the
	// asset route sits after lock acquisition, but serving read-only embedded
	// bytes needs no lock; keep behaviour observable-equivalent for clients.
	if coordinated {
		a.mu.Lock()
		if a.draining {
			a.mu.Unlock()
			body := map[string]any{"error": "Приложение завершает работу. Дождитесь остановки."}
			if isImport {
				body["restoreNotStarted"] = true
			}
			writeJSON(w, 503, body)
			return
		}
		if a.backupImportBusy || (isImport && a.activeRequests > 0) {
			a.mu.Unlock()
			body := map[string]any{}
			if isImport {
				body["error"] = "Импорт не начат: дождитесь завершения других операций приложения и повторите попытку."
				body["restoreNotStarted"] = true
			} else {
				body["error"] = "Импорт резервной копии выполняется. Дождитесь его завершения."
			}
			writeJSON(w, 409, body)
			return
		}
		if isImport {
			a.backupImportBusy = true
		} else {
			a.activeRequests++
		}
		a.mu.Unlock()
		defer func() {
			a.mu.Lock()
			if isImport {
				a.backupImportBusy = false
			} else {
				a.activeRequests--
			}
			a.cond.Broadcast()
			a.mu.Unlock()
		}()
	}

	defer func() {
		if rec := recover(); rec != nil {
			fmt.Fprintf(os.Stderr, "panic: %v\n", rec)
			if !headersSent(w) {
				writeJSON(w, 500, map[string]any{"error": "Внутренняя ошибка сервера"})
			}
		}
	}()

	a.route(w, r, p, isImport)
}

type statusWriter struct {
	http.ResponseWriter
	wrote bool
}

func headersSent(w http.ResponseWriter) bool {
	if sw, ok := w.(*statusWriter); ok {
		return sw.wrote
	}
	return false
}

func (w *statusWriter) WriteHeader(code int) {
	w.wrote = true
	w.ResponseWriter.WriteHeader(code)
}

func (a *app) beginDrain() {
	a.mu.Lock()
	a.draining = true
	a.cond.Broadcast()
	a.mu.Unlock()
}

func (a *app) waitForDrain() {
	a.mu.Lock()
	for a.activeRequests > 0 || a.backupImportBusy {
		a.cond.Wait()
	}
	a.mu.Unlock()
}

func (a *app) closeLabs() {
	a.beginDrain()
	a.waitForDrain()
	if a.pg != nil {
		a.pg.Close()
	}
	if a.runner != nil {
		a.runner.Close()
	}
}

// --- request helpers ---

func (a *app) checkGeneration(w http.ResponseWriter, r *http.Request, p string, isImport bool) bool {
	gen := r.Header.Get("X-Academy-Data-Generation")
	if gen == "" && r.Header.Get("X-Academy-Data-Generation") == "" {
		// Header absent: Get returns "" also when present-but-empty; JS treats
		// undefined only. Empty header value is pathological; ignore.
		if _, present := r.Header["X-Academy-Data-Generation"]; !present {
			return true
		}
	}
	mayChange := (!inList(r.Method, "GET", "HEAD", "OPTIONS") || p == "/api/exam-sessions" || strings.HasPrefix(p, "/api/exam-sessions/")) && strings.HasPrefix(p, "/api/") && p != "/api/application/shutdown"
	if mayChange && gen != a.generation() {
		w.Header().Set("X-Academy-Stale-Data", "1")
		body := map[string]any{"error": "Данные были восстановлены в другой вкладке или процессе. Сохраните несохранённые изменения в файлы и обновите страницу.", "staleData": true}
		if isImport {
			body["restoreNotStarted"] = true
		}
		writeJSON(w, 409, body)
		return false
	}
	return true
}

func inList(s string, list ...string) bool {
	for _, x := range list {
		if s == x {
			return true
		}
	}
	return false
}

// requireLocalOrigin mirrors the JS sensitive-route checks.
func requireLocalOrigin(w http.ResponseWriter, r *http.Request, devProxyMsg, originMsg string) bool {
	if r.Header.Get("X-Academy-Development-Proxy") != "" {
		writeJSON(w, 403, map[string]any{"error": devProxyMsg})
		return false
	}
	origin := r.Header.Get("Origin")
	if origin == "" || !loopbackPortRe.MatchString(r.Host) || origin != "http://"+r.Host {
		writeJSON(w, 403, map[string]any{"error": originMsg})
		return false
	}
	return true
}

const jsonCTError = "Ожидается JSON"

func (a *app) readJSONBody(w http.ResponseWriter, r *http.Request, limit int64) (map[string]any, bool) {
	ct := r.Header.Get("Content-Type")
	if !strings.HasPrefix(ct, "application/json") {
		writeJSON(w, 415, map[string]any{"error": jsonCTError})
		return nil, false
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, limit+1))
	if err != nil {
		writeJSON(w, 400, map[string]any{"error": "Некорректный JSON"})
		return nil, false
	}
	if int64(len(raw)) > limit {
		writeJSON(w, 413, map[string]any{"error": "Слишком большой запрос"})
		return nil, false
	}
	text := strings.TrimPrefix(string(raw), "\ufeff")
	if strings.TrimSpace(text) == "" {
		text = "{}"
	}
	var body map[string]any
	dec := json.NewDecoder(strings.NewReader(text))
	if err := dec.Decode(&body); err != nil || body == nil {
		writeJSON(w, 400, map[string]any{"error": "Некорректный JSON"})
		return nil, false
	}
	return body, true
}

func checkOriginHeader(w http.ResponseWriter, r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin != "" {
		u, err := url.Parse(origin)
		if err != nil || u.Host != r.Host || u.Scheme != "http" {
			writeJSON(w, 403, map[string]any{"error": "Origin не разрешён"})
			return false
		}
	}
	if !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
		writeJSON(w, 415, map[string]any{"error": jsonCTError})
		return false
	}
	return true
}

func bodyLimitFor(p string) int64 {
	switch {
	case p == "/api/playground/run":
		return 1100000
	case p == "/api/backup/import":
		return maxBackupBytes
	case strings.HasPrefix(p, "/api/go-projects"):
		return 13 * 1024 * 1024
	default:
		if regexp.MustCompile(`^/api/(?:notes|drafts)/[\w-]+$`).MatchString(p) || regexp.MustCompile(`^/api/playground/(?:draft|run)$`).MatchString(p) || regexp.MustCompile(`^/api/exercises/[\w-]+/run$`).MatchString(p) {
			return 650000
		}
		return 200000
	}
}

// --- DB helpers ---

func queryAll(db *sql.DB, query string, args ...any) ([]map[string]any, error) {
	rows, err := db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	cols, err := rows.Columns()
	if err != nil {
		return nil, err
	}
	out := []map[string]any{}
	for rows.Next() {
		vals := make([]any, len(cols))
		ptrs := make([]any, len(cols))
		for i := range vals {
			ptrs[i] = &vals[i]
		}
		if err := rows.Scan(ptrs...); err != nil {
			return nil, err
		}
		out = append(out, rowToMap(cols, vals))
	}
	return out, rows.Err()
}

func queryOne(db *sql.DB, query string, args ...any) (map[string]any, error) {
	rows, err := queryAll(db, query, args...)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, nil
	}
	src := rows[0]
	out := make(map[string]any, len(src))
	for k, v := range src {
		out[k] = v
	}
	return out, nil
}

func mustExec(db *sql.DB, query string, args ...any) (int64, error) {
	res, err := db.Exec(query, args...)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

func nowISO() string { return isoNow() }

// affected helpers for INSERT OR IGNORE ... SELECT forms
func execChanges(db *sql.DB, query string, args ...any) int64 {
	n, _ := mustExec(db, query, args...)
	return n
}

// --- static files from embedded dist ---

var staticTypes = map[string]string{
	".html":  "text/html; charset=utf-8",
	".js":    "text/javascript; charset=utf-8",
	".css":   "text/css; charset=utf-8",
	".svg":   "image/svg+xml",
	".png":   "image/png",
	".jpg":   "image/jpeg",
	".jpeg":  "image/jpeg",
	".ico":   "image/x-icon",
	".woff2": "font/woff2",
	".wasm":  "application/wasm",
	".json":  "application/json; charset=utf-8",
}

var reservedFileRe = regexp.MustCompile(`(?i)^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$`)

func serveStaticFS(w http.ResponseWriter, r *http.Request, pathname string) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.WriteHeader(405)
		_, _ = io.WriteString(w, "Метод не поддерживается")
		return
	}
	decoded, err := url.PathUnescape(pathname)
	if err != nil {
		w.WriteHeader(400)
		return
	}
	parts := strings.Split(decoded, "/")
	bad := !strings.HasPrefix(decoded, "/") || strings.Contains(decoded, "\\") || strings.ContainsRune(decoded, 0)
	if !bad {
		for _, part := range parts {
			if strings.HasPrefix(part, ".") && part != "" {
				// JS rejects any part starting with '.' (including '..' and dotfiles),
				// but the leading empty part before first '/' is fine.
				if part != "" {
					bad = true
				}
			}
			if strings.ContainsAny(part, `<>:"|?*`) || strings.HasSuffix(part, ".") || strings.HasSuffix(part, " ") || reservedFileRe.MatchString(part) {
				bad = true
			}
		}
	}
	if bad {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.WriteHeader(403)
		_, _ = io.WriteString(w, "Доступ запрещён")
		return
	}
	requested := "index.html"
	if decoded != "/" {
		requested = strings.TrimPrefix(decoded, "/")
	}
	cleaned := path.Clean(requested)
	if strings.HasPrefix(cleaned, "../") || cleaned == ".." {
		w.WriteHeader(403)
		return
	}
	tryPaths := []string{"assets/dist/" + cleaned}
	if cleaned == "." {
		tryPaths = []string{"assets/dist/index.html"}
	}
	for _, tp := range tryPaths {
		data, err := fs.ReadFile(assetsFS, tp)
		if err != nil {
			continue
		}
		ext := strings.ToLower(path.Ext(tp))
		ct, ok := staticTypes[ext]
		if !ok {
			ct = "application/octet-stream"
		}
		w.Header().Set("Content-Type", ct)
		w.Header().Set("Content-Length", strconv.Itoa(len(data)))
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.WriteHeader(200)
		if r.Method != http.MethodHead {
			_, _ = w.Write(data)
		}
		return
	}
	// SPA fallback for document navigation only
	if path.Ext(requested) == "" && strings.Contains(r.Header.Get("Accept"), "text/html") {
		data, err := fs.ReadFile(assetsFS, "assets/dist/index.html")
		if err == nil {
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.Header().Set("Content-Length", strconv.Itoa(len(data)))
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.WriteHeader(200)
			if r.Method != http.MethodHead {
				_, _ = w.Write(data)
			}
			return
		}
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(404)
	_, _ = io.WriteString(w, "Файл не найден")
}

var _ = mime.TypeByExtension
var _ = time.Now
