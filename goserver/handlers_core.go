package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

func (a *app) route(w http.ResponseWriter, r *http.Request, p string, isImport bool) {
	m := r.Method
	// lesson assets (read-only embedded PNGs)
	if (m == "GET" || m == "HEAD") && strings.HasPrefix(p, "/api/lesson-assets/") {
		a.handleLessonAsset(w, r, strings.TrimPrefix(p, "/api/lesson-assets/"))
		return
	}
	if m == "GET" && p == "/api/health" {
		body := map[string]any{"name": "go-backend-academy", "status": "ok"}
		if a.draining {
			body["status"] = "stopping"
		}
		if a.healthIdentity != "" {
			body["identity"] = a.healthIdentity
		}
		writeJSON(w, 200, body)
		return
	}
	if m == "GET" && p == "/api/backup/generation" {
		writeJSON(w, 200, map[string]any{"generation": a.generation()})
		return
	}
	if m == "GET" && p == "/api/first-setup" {
		state := readFirstSetup(a.firstSetupPath)
		if !truthy(state["completed"]) && !truthy(state["invalid"]) && !truthy(state["reset"]) && !truthy(state["disabled"]) && a.existed {
			writeJSON(w, 200, map[string]any{"completed": true, "setup": nil, "legacy": true})
			return
		}
		writeJSON(w, 200, state)
		return
	}
	if !a.checkGeneration(w, r, p, isImport) {
		return
	}
	// ZIP project import (raw binary body)
	if m == "POST" && p == "/api/go-projects/import-zip" {
		a.handleProjectZipImport(w, r)
		return
	}
	// PostgreSQL archive restore (raw binary body)
	if m == "POST" && (p == "/api/docker-postgres/restore" || p == "/api/persistent-postgres/restore") {
		a.pg.handleRestore(w, r, p)
		return
	}
	if m == "POST" && p == "/api/application/shutdown" {
		// handled below with JSON body rules of JS (content-type check is skipped
		// for shutdown in JS because it sits after the generic check? In JS the
		// generic JSON check applies to all non-GET /api except shutdown is
		// excluded from mayChange but NOT from JSON check. Keep same: parse JSON below.)
	}
	var body map[string]any
	if m != "GET" && m != "HEAD" {
		// JS generic check for /api non-GET
		if !checkOriginHeader(w, r) {
			return
		}
		b, ok := a.readJSONBody(w, r, bodyLimitFor(p))
		if !ok {
			return
		}
		body = b
	}
	_ = isImport

	// shutdown
	if m == "POST" && p == "/api/application/shutdown" {
		a.handleShutdown(w, r, body)
		return
	}
	// backup
	if m == "GET" && p == "/api/backup" {
		raw, err := serializeBackup(a.db, a.ct)
		if err != nil {
			writeJSON(w, 422, map[string]any{"error": "Не удалось подготовить восстанавливаемую JSON-копию: " + err.Error() + " Закройте приложение и скопируйте всю папку данных."})
			return
		}
		writeJSONRaw(w, 200, raw)
		return
	}
	if m == "POST" && p == "/api/backup/import" {
		// Validate first: a malformed copy must not write anything,
		// not even the pre-import safety snapshot.
		if _, err := validateBackup(body, a.ct); err != nil {
			writeJSON(w, 400, map[string]any{"error": "Не удалось импортировать копию: " + err.Error()})
			return
		}
		if err := safetyBackup(a.db, a.dataDir, "import"); err != nil {
			// JS safety backup failure aborts import inside transaction; mirror by refusing.
			writeJSON(w, 400, map[string]any{"error": "Не удалось импортировать копию: " + err.Error()})
			return
		}
		if err := importBackup(a.db, body, a.ct); err != nil {
			writeJSON(w, 400, map[string]any{"error": "Не удалось импортировать копию: " + err.Error()})
			return
		}
		writeJSON(w, 200, map[string]any{"ok": true})
		return
	}
	// first setup mutations
	if m == "POST" && p == "/api/first-setup/complete" {
		if a.firstSetupPath == "" {
			writeJSON(w, 400, map[string]any{"error": "Файл первой настройки недоступен в этом режиме"})
			return
		}
		setup := writeFirstSetup(a.firstSetupPath, body, nowISO())
		if setup == nil {
			writeJSON(w, 400, map[string]any{"error": "Некорректные результаты первой настройки"})
			return
		}
		if setup["postgresReady"] == true && !containsStr(asStringSlice(setup["skipped"]), "postgres") {
			go a.pg.autoConnect(true)
		}
		writeJSON(w, 200, map[string]any{"completed": true, "setup": setup})
		return
	}
	if m == "POST" && p == "/api/first-setup/reset" {
		if body["confirmed"] != true {
			writeJSON(w, 400, map[string]any{"error": "Подтвердите повторную первую настройку"})
			return
		}
		if a.firstSetupPath == "" || !resetFirstSetup(a.firstSetupPath, nowISO()) {
			writeJSON(w, 400, map[string]any{"error": "Файл первой настройки недоступен в этом режиме"})
			return
		}
		writeJSON(w, 200, map[string]any{"completed": false, "setup": nil})
		return
	}

	// flashcards
	if a.handleFlashcards(w, r, p, body) {
		return
	}
	// design cases
	if a.handleDesignCases(w, r, p, body) {
		return
	}
	// sql assignments & attempts & drafts & check (check implemented in pg file)
	if a.handleSQLAssignments(w, r, p, body) {
		return
	}
	// go dependencies prepare
	if m == "POST" && p == "/api/go-dependencies/prepare" {
		if !requireLocalOrigin(w, r, "Загрузка доступна только через локальный адрес приложения.", "Загрузка доступна только через локальный адрес приложения.") {
			return
		}
		if body["confirmed"] != true {
			writeJSON(w, 400, map[string]any{"error": "Подтвердите сетевую загрузку."})
			return
		}
		data, status, errText := a.prepareGoDependencies(r.Context(), body["goSum"])
		if errText != "" {
			writeJSON(w, status, map[string]any{"error": truncateRunes(errText, 1000)})
			return
		}
		writeJSON(w, 200, data)
		return
	}
	// projects & attempts
	if a.handleProjects(w, r, p, body) {
		return
	}
	// catalog / exams / diagnostic / practice completions
	if m == "GET" && p == "/api/catalog" {
		if a.ct.catalogJSON != "" {
			writeJSONRaw(w, 200, a.ct.catalogJSON)
		} else {
			writeJSON(w, 200, a.ct.publicCatalog())
		}
		return
	}
	if a.handleExams(w, r, p, body) {
		return
	}
	if a.handleDiagnostic(w, r, p, body) {
		return
	}
	if m == "DELETE" && completionRe.MatchString(p) {
		if body["confirmed"] != true {
			writeJSON(w, 400, map[string]any{"error": "Подтвердите удаление отметки."})
			return
		}
		mm := completionRe.FindStringSubmatch(p)
		n := execChanges(a.db, `DELETE FROM practice_completions WHERE id=?`, mm[1]+":"+mm[2])
		if n == 0 {
			writeJSON(w, 404, map[string]any{"error": "Отметка не найдена."})
			return
		}
		writeJSON(w, 200, map[string]any{"ok": true})
		return
	}
	// state
	if m == "GET" && p == "/api/state" {
		a.handleState(w, r)
		return
	}
	// daily plans
	if a.handleDailyPlans(w, r, p, body) {
		return
	}
	// designs
	if a.handleDesigns(w, r, p, body) {
		return
	}
	// lessons: quiz attempts, quiz, complete
	if a.handleLessons(w, r, p, body) {
		return
	}
	// drafts / notes / bookmarks / reviews / settings
	if a.handlePersonal(w, r, p, body) {
		return
	}
	// postgres families
	if strings.HasPrefix(p, "/api/postgres") || strings.HasPrefix(p, "/api/docker-postgres") || strings.HasPrefix(p, "/api/persistent-postgres") {
		a.pg.handle(w, r, p, body)
		return
	}
	// sql sandbox
	if m == "POST" && p == "/api/sql/run" {
		q, _ := body["query"].(string)
		result := runSQL(q, r.Context())
		status := 200
		if result["ok"] != true {
			status = 400
		}
		writeJSON(w, status, result)
		return
	}
	// playground draft/run
	if m == "GET" && p == "/api/playground/draft" {
		row, _ := queryOne(a.db, `SELECT code,version FROM drafts WHERE exercise='playground'`)
		if row == nil {
			writeJSON(w, 200, map[string]any{"code": nil, "version": 0})
			return
		}
		writeJSON(w, 200, map[string]any{"code": row["code"], "version": asInt64(row["version"])})
		return
	}
	if m == "PUT" && p == "/api/playground/draft" {
		a.putDraft(w, body, "playground")
		return
	}
	if m == "POST" && p == "/api/playground/run" {
		if r.Header.Get("X-Academy-Development-Proxy") != "" {
			writeJSON(w, 403, map[string]any{"error": "Запуск кода через dev-прокси запрещён"})
			return
		}
		if !requireLocalOrigin(w, r, "", "Runner доступен только через локальный адрес приложения") {
			return
		}
		code, _ := body["code"].(string)
		mode, _ := body["mode"].(string)
		stdinRaw, hasStdin := body["stdin"]
		argsRaw, hasArgs := body["args"]
		valid := true
		if len(code) > 100000 || (mode != "program" && mode != "format") {
			valid = false
		}
		var stdin *string
		if hasStdin {
			s, ok := stdinRaw.(string)
			if !ok || mode != "program" || !validRunnerStdin(s) {
				valid = false
			} else {
				stdin = &s
			}
		}
		var args []string
		if hasArgs {
			if !validRunnerArgs(argsRaw) || mode != "program" {
				valid = false
			} else {
				args = stringSliceFromAny(argsRaw)
			}
		}
		if !valid {
			writeJSON(w, 400, map[string]any{"error": "Некорректный код, режим, стандартный ввод или аргументы."})
			return
		}
		result := a.runner.Run(r.Context(), "playground", code, mode, stdin, args)
		writeJSON(w, 200, result)
		return
	}
	// runner compat endpoints
	if m == "POST" && p == "/api/runner/cleanup" {
		if !requireLocalOrigin(w, r, "Очистка через dev-прокси запрещена", "Очистка доступна только через локальный адрес приложения") {
			return
		}
		if body["confirmed"] != true {
			writeJSON(w, 400, map[string]any{"error": "Подтвердите проверку Runner"})
			return
		}
		writeJSON(w, 200, a.runner.RetryCleanup())
		return
	}
	if m == "POST" && p == "/api/runner/image" {
		if !requireLocalOrigin(w, r, "Загрузка через dev-прокси запрещена", "Подготовка Runner доступна только локально") {
			return
		}
		if body["confirmed"] != true {
			writeJSON(w, 400, map[string]any{"error": "Необходимо подтвердить подготовку Runner"})
			return
		}
		writeJSON(w, 200, a.runner.PrepareImage())
		return
	}
	if m == "GET" && p == "/api/runner" {
		if r.Header.Get("X-Academy-Development-Proxy") != "" {
			writeJSON(w, 200, map[string]any{"available": false, "status": "Runner Unavailable", "message": "Запуск кода через dev-прокси отключён. Откройте локальную собранную версию."})
			return
		}
		writeJSON(w, 200, a.runner.Status())
		return
	}
	// exercises
	if a.handleExercises(w, r, p, body) {
		return
	}

	if strings.HasPrefix(p, "/api/") {
		writeJSON(w, 404, map[string]any{"error": "Маршрут не найден"})
		return
	}
	serveStaticFS(w, r, p)
}

var completionRe = regexp.MustCompile(`^/api/practice-completions/(project|sql)/([a-z0-9-]{1,80})$`)

func truthy(v any) bool {
	b, _ := v.(bool)
	return b
}

func asStringSlice(v any) []string {
	arr, _ := v.([]any)
	out := []string{}
	for _, x := range arr {
		if s, ok := x.(string); ok {
			out = append(out, s)
		}
	}
	return out
}

func containsStr(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

func (a *app) handleShutdown(w http.ResponseWriter, r *http.Request, body map[string]any) {
	if r.Header.Get("X-Academy-Development-Proxy") != "" {
		writeJSON(w, 403, map[string]any{"error": "Остановка через dev-прокси запрещена"})
		return
	}
	origin := r.Header.Get("Origin")
	if origin == "" || !loopbackPortRe.MatchString(r.Host) || origin != "http://"+r.Host {
		writeJSON(w, 403, map[string]any{"error": "Остановка доступна только через локальный адрес приложения"})
		return
	}
	if body["confirmed"] != true {
		writeJSON(w, 400, map[string]any{"error": "Подтвердите остановку приложения"})
		return
	}
	if a.onShutdown == nil {
		writeJSON(w, 503, map[string]any{"error": "Остановка из интерфейса недоступна в этом режиме"})
		return
	}
	a.mu.Lock()
	if a.shutdownQueued {
		a.mu.Unlock()
		writeJSON(w, 409, map[string]any{"error": "Остановка уже запрошена"})
		return
	}
	a.shutdownQueued = true
	a.mu.Unlock()
	writeJSON(w, 202, map[string]any{"accepted": true, "message": "Запрос принят. Это ещё не подтверждение завершения процесса."})
	go func() {
		time.Sleep(50 * time.Millisecond)
		a.beginDrain()
		a.onShutdown()
	}()
}

func (a *app) handleLessonAsset(w http.ResponseWriter, r *http.Request, asset string) {
	allowed := false
	for _, l := range a.ct.lessons {
		blocks, _ := l["content"].(map[string]any)
		if blocks == nil {
			continue
		}
		bl, _ := blocks["blocks"].([]any)
		for _, b := range bl {
			bm, ok := b.(map[string]any)
			if ok && bm["type"] == "image" && bm["asset"] == asset {
				allowed = true
			}
		}
	}
	if !allowed {
		writeJSON(w, 404, map[string]any{"error": "Иллюстрация не найдена."})
		return
	}
	if regexp.MustCompile(`\.\.|\\`).MatchString(asset) || strings.HasPrefix(asset, "/") {
		writeJSON(w, 404, map[string]any{"error": "Иллюстрация недоступна."})
		return
	}
	data, err := readAsset("assets/content/lesson-assets/" + asset)
	if err != nil || !validLessonPng(data) {
		writeJSON(w, 404, map[string]any{"error": "Иллюстрация недоступна."})
		return
	}
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
	w.WriteHeader(200)
	if r.Method != http.MethodHead {
		_, _ = w.Write(data)
	}
}

func validLessonPng(b []byte) bool {
	if len(b) < 45 || len(b) > 4*1024*1024 {
		return false
	}
	sig := []byte{137, 80, 78, 71, 13, 10, 26, 10}
	for i := 0; i < 8; i++ {
		if b[i] != sig[i] {
			return false
		}
	}
	at := 8
	first := true
	hasData, hasEnd := false, false
	for at+12 <= len(b) {
		length := int(b[at])<<24 | int(b[at+1])<<16 | int(b[at+2])<<8 | int(b[at+3])
		if length > len(b)-at-12 {
			return false
		}
		typ := string(b[at+4 : at+8])
		if !regexp.MustCompile(`^[A-Za-z]{4}$`).MatchString(typ) {
			return false
		}
		if first {
			if typ != "IHDR" || length != 13 {
				return false
			}
			width := int(b[at+8])<<24 | int(b[at+9])<<16 | int(b[at+10])<<8 | int(b[at+11])
			height := int(b[at+12])<<24 | int(b[at+13])<<16 | int(b[at+14])<<8 | int(b[at+15])
			if width == 0 || height == 0 || width > 4096 || height > 4096 || width*height > 16000000 {
				return false
			}
			first = false
		} else if typ == "IHDR" || typ == "acTL" || typ == "fcTL" || typ == "fdAT" {
			return false
		}
		if typ == "IDAT" {
			hasData = true
		}
		if typ == "IEND" {
			if length != 0 || !hasData || at+12 != len(b) {
				return false
			}
			hasEnd = true
			break
		}
		at += 12 + length
	}
	return !first && hasEnd
}

// ---- first setup file ----

const firstSetupFile = "academy-setup.json"

func readFirstSetup(path string) map[string]any {
	if path == "" {
		return map[string]any{"completed": true, "setup": nil, "disabled": true}
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return map[string]any{"completed": false, "setup": nil}
		}
		return map[string]any{"completed": false, "setup": nil, "invalid": true}
	}
	var setup map[string]any
	if err := json.Unmarshal(raw, &setup); err != nil {
		return map[string]any{"completed": false, "setup": nil, "invalid": true}
	}
	if setup["version"] == float64(1) && setup["completed"] == false {
		return map[string]any{"completed": false, "setup": nil, "reset": true}
	}
	if validFirstSetup(setup) {
		return map[string]any{"completed": true, "setup": setup}
	}
	return map[string]any{"completed": false, "setup": nil, "invalid": true}
}

func validFirstSetup(v map[string]any) bool {
	if v == nil || v["version"] != float64(1) || v["completed"] != true {
		return false
	}
	if !validTimestamp(v["completedAt"]) {
		return false
	}
	nullable := func(x any) bool {
		return x == true || x == false || x == nil
	}
	for _, k := range []string{"dockerAvailable", "goReady", "postgresReady"} {
		if !nullable(v[k]) {
			if _, present := v[k]; !present {
				return false
			}
			if !nullable(v[k]) {
				return false
			}
		}
	}
	skipped, ok := v["skipped"].([]any)
	if !ok || len(skipped) > 3 {
		return false
	}
	seen := map[string]bool{}
	for _, s := range skipped {
		str, _ := s.(string)
		if str != "docker" && str != "go" && str != "postgres" || seen[str] {
			return false
		}
		seen[str] = true
	}
	return true
}

func writeFirstSetupFile(path string, setup map[string]any) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	tmp := fmt.Sprintf(".%s.tmp", firstSetupFile)
	tmpPath := filepath.Join(filepath.Dir(path), tmp)
	raw, _ := json.MarshalIndent(setup, "", "  ")
	raw = append(raw, '\n')
	if err := os.WriteFile(tmpPath, raw, 0o600); err != nil {
		return err
	}
	return os.Rename(tmpPath, path)
}

func writeFirstSetup(path string, input map[string]any, completedAt string) map[string]any {
	nullable := func(x any) (any, bool) {
		if x == true || x == false || x == nil {
			return x, true
		}
		return nil, false
	}
	dv, ok1 := nullable(input["dockerAvailable"])
	gv, ok2 := nullable(input["goReady"])
	pv, ok3 := nullable(input["postgresReady"])
	skippedRaw, isArr := input["skipped"].([]any)
	if !ok1 || !ok2 || !ok3 || !isArr || len(skippedRaw) > 3 {
		return nil
	}
	seen := map[string]bool{}
	skipped := []string{}
	for _, s := range skippedRaw {
		str, _ := s.(string)
		if (str != "docker" && str != "go" && str != "postgres") || seen[str] {
			return nil
		}
		seen[str] = true
		skipped = append(skipped, str)
	}
	setup := map[string]any{
		"version": 1, "completed": true, "completedAt": completedAt,
		"dockerAvailable": dv, "goReady": gv, "postgresReady": pv, "skipped": skipped,
	}
	if err := writeFirstSetupFile(path, setup); err != nil {
		return nil
	}
	return setup
}

func resetFirstSetup(path, resetAt string) bool {
	marker := map[string]any{"version": 1, "completed": false, "resetAt": resetAt}
	return writeFirstSetupFile(path, marker) == nil
}

var _ = io.Discard
