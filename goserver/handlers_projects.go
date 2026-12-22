package main

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"hash/crc32"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

var (
	projectAttemptRe = regexp.MustCompile(`^/api/project-attempts/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$`)
	projectRe        = regexp.MustCompile(`^/api/go-projects/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})(/run)?$`)
	exerciseRe       = regexp.MustCompile(`^/api/exercises/([\w-]+)/attempts(?:/(\d+))?$`)
	exerciseRunRe    = regexp.MustCompile(`^/api/exercises/([\w-]+)/run$`)
)

func filesFromAny(v any) []map[string]any {
	arr, _ := v.([]any)
	out := []map[string]any{}
	for _, item := range arr {
		if m, ok := item.(map[string]any); ok {
			out = append(out, m)
		}
	}
	return out
}

func bodyFiles(body map[string]any) []map[string]any { return filesFromAny(body["files"]) }

func truncateRunes(s string, max int) string {
	if len(s) <= max {
		return s
	}
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max])
}

func truncateHistoryOutput(s string) string {
	if len([]rune(s)) > 20000 {
		return truncateRunes(s, 19960) + "\n[Вывод обрезан в истории]"
	}
	return s
}

func setProjectModules(tx *sql.Tx, id string, proxy any) (string, bool) {
	// returns (errorMessage, fatal)
	if proxy == nil {
		_, _ = tx.Exec(`DELETE FROM go_project_modules WHERE project_id=?`, id)
		return "", false
	}
	pm, ok := proxy.(map[string]any)
	if !ok || validateModuleProxy(pm) != "" {
		return "Некорректные зависимости проекта", true
	}
	raw := marshalJSON(pm)
	var used int64
	_ = tx.QueryRow(`SELECT COALESCE(SUM(length(CAST(proxy AS BLOB))),0) FROM go_project_modules WHERE project_id<>?`, id).Scan(&used)
	if used+int64(len(raw)) > maxProjectProxy {
		return "Недостаточно места для зависимостей проектов. Удалите ненужные наборы и повторите.", true
	}
	if _, err := tx.Exec(`INSERT INTO go_project_modules(project_id,proxy) VALUES (?,?) ON CONFLICT(project_id) DO UPDATE SET proxy=excluded.proxy`, id, raw); err != nil {
		return "Некорректные зависимости проекта", true
	}
	return "", false
}

func (a *app) handleProjects(w http.ResponseWriter, r *http.Request, p string, body map[string]any) bool {
	m := r.Method
	if m == "GET" && p == "/api/project-attempts" {
		rows, _ := queryAll(a.db, `SELECT id,project_id,project_title,assignment_id,assignment_title,status,created,EXISTS(SELECT 1 FROM project_attempt_modules m WHERE m.attempt_id=project_attempts.id) AS has_module_proxy FROM project_attempts ORDER BY created DESC,rowid DESC`)
		writeJSON(w, 200, rows)
		return true
	}
	if mm := projectAttemptRe.FindStringSubmatch(p); mm != nil {
		row, _ := queryOne(a.db, `SELECT * FROM project_attempts WHERE id=?`, mm[1])
		if row == nil {
			writeJSON(w, 404, map[string]any{"error": "Попытка не найдена."})
			return true
		}
		if m == "GET" {
			var saved *string
			var raw string
			if err := a.db.QueryRow(`SELECT proxy FROM project_attempt_modules WHERE attempt_id=?`, row["id"]).Scan(&raw); err == nil {
				saved = &raw
			}
			var moduleProxy any
			if saved != nil {
				var pm map[string]any
				if json.Unmarshal([]byte(*saved), &pm) != nil || validateModuleProxy(pm) != "" {
					writeJSON(w, 500, map[string]any{"error": "Сохранённый набор зависимостей повреждён."})
					return true
				}
				moduleProxy = pm
			}
			var files any
			_ = json.Unmarshal([]byte(asString(row["files"])), &files)
			out := map[string]any{}
			for k, v := range row {
				out[k] = v
			}
			out["files"] = files
			out["moduleProxy"] = moduleProxy
			writeJSON(w, 200, out)
			return true
		}
		if m == "DELETE" {
			if body["confirmed"] != true {
				writeJSON(w, 400, map[string]any{"error": "Подтвердите удаление попытки."})
				return true
			}
			tx, err := a.db.Begin()
			if err != nil {
				writeJSON(w, 500, map[string]any{"error": "Внутренняя ошибка сервера"})
				return true
			}
			res, _ := tx.Exec(`DELETE FROM project_attempts WHERE id=?`, mm[1])
			n, _ := res.RowsAffected()
			_, _ = tx.Exec(`DELETE FROM project_attempt_modules WHERE attempt_id=?`, mm[1])
			if err := tx.Commit(); err != nil {
				writeJSON(w, 500, map[string]any{"error": "Внутренняя ошибка сервера"})
				return true
			}
			if n == 0 {
				writeJSON(w, 404, map[string]any{"error": "Попытка не найдена."})
				return true
			}
			writeJSON(w, 200, map[string]any{"ok": true})
			return true
		}
		return true
	}
	if m == "GET" && p == "/api/project-assignments" {
		out := []map[string]any{}
		for _, t := range a.ct.projectAssignments {
			out = append(out, map[string]any{"id": t["id"], "title": t["title"], "description": t["description"]})
		}
		writeJSON(w, 200, out)
		return true
	}
	if m == "GET" && p == "/api/go-projects" {
		rows, _ := queryAll(a.db, `SELECT id,title,version,created,updated FROM go_projects ORDER BY updated DESC,id`)
		writeJSON(w, 200, rows)
		return true
	}
	if m == "POST" && p == "/api/go-projects" {
		title, _ := body["title"].(string)
		files := bodyFiles(body)
		errText := validateGoProject(title, files)
		proxyRaw, hasProxy := body["moduleProxy"]
		if errText == "" && hasProxy && proxyRaw != nil {
			if pm, ok := proxyRaw.(map[string]any); !ok || validateModuleProxy(pm) != "" {
				errText = "Некорректный набор файлов локального Go proxy."
			}
		}
		if errText != "" {
			writeJSON(w, 400, map[string]any{"error": errText})
			return true
		}
		trimmed := trim(title)
		id := newUUID()
		stamp := nowISO()
		tx, err := a.db.Begin()
		if err != nil {
			writeJSON(w, 500, map[string]any{"error": "Внутренняя ошибка сервера"})
			return true
		}
		res, err := tx.Exec(`INSERT INTO go_projects (id,title,files,version,created,updated) SELECT ?,?,?,1,?,? WHERE (SELECT count(*) FROM go_projects)<?`,
			id, trimmed, marshalJSON(files), stamp, stamp, maxGoProjects)
		if err != nil {
			tx.Rollback()
			writeJSON(w, 500, map[string]any{"error": "Внутренняя ошибка сервера"})
			return true
		}
		n, _ := res.RowsAffected()
		if n > 0 && hasProxy {
			if qerr, _ := setProjectModules(tx, id, proxyRaw); qerr != "" {
				tx.Rollback()
				writeJSON(w, 409, map[string]any{"error": qerr})
				return true
			}
		}
		if err := tx.Commit(); err != nil {
			writeJSON(w, 500, map[string]any{"error": "Внутренняя ошибка сервера"})
			return true
		}
		if n == 0 {
			writeJSON(w, 409, map[string]any{"error": "Достигнут предел проектов."})
			return true
		}
		out := map[string]any{"id": id, "title": trimmed, "files": files, "version": 1, "created": stamp, "updated": stamp}
		if hasProxy {
			out["moduleProxy"] = proxyRaw
		}
		writeJSON(w, 201, out)
		return true
	}
	if mm := projectRe.FindStringSubmatch(p); mm != nil {
		row, _ := queryOne(a.db, `SELECT * FROM go_projects WHERE id=?`, mm[1])
		if row == nil {
			writeJSON(w, 404, map[string]any{"error": "Проект не найден."})
			return true
		}
		isRun := mm[2] == "/run"
		if !isRun && m == "GET" {
			var proxy any
			var raw string
			if err := a.db.QueryRow(`SELECT proxy FROM go_project_modules WHERE project_id=?`, row["id"]).Scan(&raw); err == nil {
				var pm map[string]any
				if json.Unmarshal([]byte(raw), &pm) != nil || validateModuleProxy(pm) != "" {
					writeJSON(w, 500, map[string]any{"error": "Сохранённые зависимости проекта повреждены"})
					return true
				}
				proxy = pm
			}
			var files any
			_ = json.Unmarshal([]byte(asString(row["files"])), &files)
			out := map[string]any{}
			for k, v := range row {
				out[k] = v
			}
			out["files"] = files
			out["moduleProxy"] = proxy
			writeJSON(w, 200, out)
			return true
		}
		if !isRun && m == "PUT" {
			title, _ := body["title"].(string)
			files := bodyFiles(body)
			errText := validateGoProject(title, files)
			proxyRaw, hasProxy := body["moduleProxy"]
			if errText == "" && hasProxy && proxyRaw != nil {
				if pm, ok := proxyRaw.(map[string]any); !ok || validateModuleProxy(pm) != "" {
					errText = "Некорректный набор файлов локального Go proxy."
				}
			}
			ver := numVal(body, "version")
			if errText != "" {
				writeJSON(w, 400, map[string]any{"error": errText})
				return true
			}
			if !isSafeInt(ver) || ver < 1 || ver >= 9007199254740991 {
				writeJSON(w, 400, map[string]any{"error": "Некорректная версия проекта."})
				return true
			}
			trimmed := trim(title)
			stamp := nowISO()
			tx, _ := a.db.Begin()
			res, err := tx.Exec(`UPDATE go_projects SET title=?,files=?,version=version+1,updated=? WHERE id=? AND version=?`,
				trimmed, marshalJSON(files), stamp, row["id"], int64(ver))
			if err != nil {
				tx.Rollback()
				writeJSON(w, 500, map[string]any{"error": "Внутренняя ошибка сервера"})
				return true
			}
			n, _ := res.RowsAffected()
			if n > 0 && hasProxy {
				if qerr, _ := setProjectModules(tx, asString(row["id"]), proxyRaw); qerr != "" {
					tx.Rollback()
					writeJSON(w, 409, map[string]any{"error": qerr})
					return true
				}
			}
			if err := tx.Commit(); err != nil {
				writeJSON(w, 500, map[string]any{"error": "Внутренняя ошибка сервера"})
				return true
			}
			if n == 0 {
				writeJSON(w, 409, map[string]any{"error": "Проект изменён в другом окне. Сохраните локальные изменения перед обновлением."})
				return true
			}
			out := map[string]any{"id": row["id"], "title": trimmed, "files": files, "version": int64(ver) + 1, "created": row["created"], "updated": stamp}
			if hasProxy {
				out["moduleProxy"] = proxyRaw
			}
			writeJSON(w, 200, out)
			return true
		}
		if !isRun && m == "DELETE" {
			ver := numVal(body, "version")
			if body["confirmed"] != true || !isSafeInt(ver) || ver < 1 {
				writeJSON(w, 400, map[string]any{"error": "Подтвердите удаление и укажите версию проекта."})
				return true
			}
			tx, _ := a.db.Begin()
			res, _ := tx.Exec(`DELETE FROM go_projects WHERE id=? AND version=?`, row["id"], int64(ver))
			n, _ := res.RowsAffected()
			if n > 0 {
				_, _ = tx.Exec(`DELETE FROM go_project_modules WHERE project_id=?`, row["id"])
			}
			if err := tx.Commit(); err != nil {
				writeJSON(w, 500, map[string]any{"error": "Внутренняя ошибка сервера"})
				return true
			}
			if n == 0 {
				writeJSON(w, 409, map[string]any{"error": "Проект изменён в другом окне."})
				return true
			}
			writeJSON(w, 200, map[string]any{"ok": true})
			return true
		}
		if isRun && m == "POST" {
			if !requireLocalOrigin(w, r, "Запуск через dev-прокси запрещён.", "Запуск доступен только через локальный адрес приложения.") {
				return true
			}
			rowTitle, _ := row["title"].(string)
			files := bodyFiles(body)
			mode, _ := body["mode"].(string)
			errText := validateGoProject(rowTitle, files)
			invalid := errText != ""
			var stdinPtr *string
			if v, present := body["stdin"]; present {
				s, ok := v.(string)
				if !ok || mode != "run" || !validRunnerStdin(s) {
					invalid = true
				} else {
					stdinPtr = &s
				}
			}
			runTarget := ""
			if v, present := body["runTarget"]; present {
				s, ok := v.(string)
				if !ok || mode != "run" || !validProjectRunTarget(s, files) {
					invalid = true
				} else {
					runTarget = s
				}
			}
			var args []string
			if v, present := body["args"]; present {
				if mode != "run" || !validRunnerArgs(v) {
					invalid = true
				} else {
					args = stringSliceFromAny(v)
				}
			}
			proxyRaw, hasProxy := body["moduleProxy"]
			var proxyMap map[string]any
			if hasProxy && proxyRaw != nil {
				if pm, ok := proxyRaw.(map[string]any); !ok || validateModuleProxy(pm) != "" {
					invalid = true
				} else {
					proxyMap = pm
				}
			}
			if mode != "run" && mode != "build" && mode != "test" && mode != "assignment" {
				invalid = true
			}
			if body["confirmed"] != true {
				invalid = true
			}
			assignmentID, _ := body["assignment"].(string)
			if mode == "assignment" && a.ct.projectByID[assignmentID] == nil {
				invalid = true
			}
			if invalid {
				msg := errText
				if msg == "" {
					msg = "Подтвердите запуск и выберите режим."
				}
				writeJSON(w, 400, map[string]any{"error": msg})
				return true
			}
			if mode == "assignment" && hasProxy && proxyRaw != nil {
				raw := marshalJSON(proxyRaw)
				var used int64
				_ = a.db.QueryRow(`SELECT COALESCE(SUM(length(CAST(proxy AS BLOB))),0) FROM project_attempt_modules`).Scan(&used)
				if used+int64(len(raw)) > maxProxyHistory {
					writeJSON(w, 409, map[string]any{"error": "Недостаточно места для сохранения зависимостей в истории. Удалите ненужные попытки и повторите."})
					return true
				}
			}
			result := a.runner.RunProject(r.Context(), files, mode, assignmentID, stdinPtr, runTarget, args, proxyMap)
			if mode != "assignment" {
				writeJSON(w, 200, result)
				return true
			}
			historySaved, progressSaved := false, false
			var historyWarning string
			status, _ := result["status"].(string)
			if projectAttemptStatuses[status] {
				task := a.ct.projectByID[assignmentID]
				message, _ := result["message"].(string)
				output, _ := result["output"].(string)
				attempt := map[string]any{
					"id": newUUID(), "project_id": row["id"], "project_title": row["title"],
					"assignment_id": task["id"], "assignment_title": task["title"],
					"files": marshalJSON(files), "status": status,
					"message": truncateRunes(message, 1000), "output": truncateHistoryOutput(output),
					"created": nowISO(),
				}
				if validateProjectAttemptRow(attempt) {
					var saveProxy map[string]any
					if hasProxy {
						saveProxy = proxyMap
					}
					historySaved, progressSaved = a.savePracticeAttempt("project", attempt, saveProxy)
				}
				if !historySaved {
					historyWarning = "Результат не сохранён в историю. Освободите место или проверьте хранилище; этот результат не подтверждает сохранённый прогресс."
				}
			} else {
				historyWarning = "Результат Runner не сохранён в историю."
			}
			out := map[string]any{}
			for k, v := range result {
				out[k] = v
			}
			out["historySaved"] = historySaved
			out["progressSaved"] = progressSaved
			if !historySaved {
				out["historyWarning"] = historyWarning
			}
			writeJSON(w, 200, out)
			return true
		}
		return true
	}
	return false
}

// ---------- ZIP import ----------

const maxSourceZipBytes = 2 * 1024 * 1024
const maxSourceZipEntries = 1000

func crc32Of(b []byte) uint32 { return crc32.ChecksumIEEE(b) }

func (a *app) handleProjectZipImport(w http.ResponseWriter, r *http.Request) {
	if r.Header.Get("X-Academy-Development-Proxy") != "" || r.Header.Get("Origin") == "" || !loopbackPortRe.MatchString(r.Host) || r.Header.Get("Origin") != "http://"+r.Host {
		writeJSON(w, 403, map[string]any{"error": "Импорт ZIP доступен только через локальный адрес приложения."})
		return
	}
	if r.Header.Get("Content-Type") != "application/zip" {
		writeJSON(w, 415, map[string]any{"error": "Ожидается ZIP архив."})
		return
	}
	if r.Header.Get("X-Academy-Confirm") != "yes" {
		writeJSON(w, 400, map[string]any{"error": "Подтвердите импорт ZIP."})
		return
	}
	a.mu.Lock()
	if a.zipImportBusy {
		a.mu.Unlock()
		writeJSON(w, 409, map[string]any{"error": "Другой импорт ZIP уже выполняется."})
		return
	}
	a.zipImportBusy = true
	a.mu.Unlock()
	defer func() {
		a.mu.Lock()
		a.zipImportBusy = false
		a.mu.Unlock()
	}()

	raw, err := io.ReadAll(io.LimitReader(r.Body, maxSourceZipBytes+1))
	if err != nil || len(raw) > maxSourceZipBytes {
		writeJSON(w, 413, map[string]any{"error": "ZIP превышает ограничение 2 МиБ."})
		return
	}
	files, skipped, errText := readProjectSourceZip(raw)
	if errText != "" {
		writeJSON(w, 400, map[string]any{"error": truncateRunes(errText, 1000)})
		return
	}
	writeJSON(w, 200, map[string]any{"title": "Импорт ZIP", "files": files, "skipped": skipped})
}

func readProjectSourceZip(raw []byte) ([]map[string]any, []string, string) {
	zr, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		return nil, nil, "Некорректный ZIP архив."
	}
	if len(zr.File) > maxSourceZipEntries {
		return nil, nil, "В ZIP слишком много записей."
	}
	files := []map[string]any{}
	skipped := []string{}
	seen := map[string]bool{}
	filePaths := map[string]bool{}
	dirPaths := map[string]bool{}
	total := 0
	for _, f := range zr.File {
		name := f.Name
		isDir := strings.HasSuffix(name, "/")
		plain := strings.TrimSuffix(name, "/")
		parts := strings.Split(plain, "/")
		badPath := plain == "" || len(name) > 1024 || strings.ContainsAny(name, "\x00\x01\x02\x03\x04\x05\x06\x07\x08\x09\x0a\x0b\x0c\x0d\x0e\x0f\x10\x11\x12\x13\x14\x15\x16\x17\x18\x19\x1a\x1b\x1c\x1d\x1e\x1f\x7f\\") || !utf8.ValidString(name) || strings.HasPrefix(name, "/") || regexp.MustCompile(`^[A-Za-z]:`).MatchString(name)
		if !badPath {
			for _, part := range parts {
				if part == "" || part == "." || part == ".." {
					badPath = true
				}
			}
		}
		if badPath {
			return nil, nil, "Опасный или некорректный путь в ZIP."
		}
		if f.Flags&0x800 != 0 && !utf8.ValidString(name) {
			return nil, nil, "Некорректное имя файла UTF-8 в ZIP."
		}
		mode := (f.ExternalAttrs >> 16) & 0xf000
		if f.Flags&1 != 0 || (mode != 0 && mode != 0x8000 && mode != 0x4000) || (isDir && mode == 0x8000) || (!isDir && mode == 0x4000) {
			return nil, nil, "Ссылки, зашифрованные или специальные файлы ZIP не поддерживаются."
		}
		key := strings.ToLower(plain)
		if seen[key] {
			return nil, nil, "Повторяющиеся пути в ZIP."
		}
		seen[key] = true
		conflict := false
		for i := 1; i < len(parts); i++ {
			parent := strings.ToLower(strings.Join(parts[:i], "/"))
			if filePaths[parent] {
				conflict = true
			}
			dirPaths[parent] = true
		}
		if conflict {
			return nil, nil, "Файл и каталог ZIP конфликтуют."
		}
		if isDir {
			if filePaths[key] {
				return nil, nil, "Файл и каталог ZIP конфликтуют."
			}
			dirPaths[key] = true
			continue
		}
		if dirPaths[key] {
			return nil, nil, "Файл и каталог ZIP конфликтуют."
		}
		filePaths[key] = true
		if !validProjectPath(name, false) {
			skipped = append(skipped, name)
			continue
		}
		if len(files) >= 40 || f.UncompressedSize64 > 50000 || total+int(f.UncompressedSize64) > 100000 {
			return nil, nil, "Размер или число файлов проекта превышает ограничение."
		}
		if f.Method != zip.Store && f.Method != zip.Deflate {
			return nil, nil, "Метод сжатия ZIP не поддерживается."
		}
		rc, err := f.Open()
		if err != nil {
			return nil, nil, "Не удалось прочитать запись ZIP."
		}
		content, err := io.ReadAll(io.LimitReader(rc, 50001))
		_ = rc.Close()
		if err != nil {
			if strings.Contains(err.Error(), "checksum") {
				return nil, nil, "Контрольная сумма ZIP не совпала."
			}
			return nil, nil, "Не удалось прочитать запись ZIP."
		}
		if len(content) > 50000 || total+len(content) > 100000 {
			return nil, nil, "Размер или число файлов проекта превышает ограничение."
		}
		data := content
		if bytes.HasPrefix(data, []byte{0xEF, 0xBB, 0xBF}) {
			data = data[3:]
		}
		if !utf8.Valid(data) {
			return nil, nil, "Файл проекта должен содержать корректный UTF-8."
		}
		if crc32Of(content) != f.CRC32 {
			return nil, nil, "Контрольная сумма ZIP не совпала."
		}
		total += len(content)
		files = append(files, map[string]any{"path": name, "content": string(data)})
	}
	if errText := validateGoProject("Импорт ZIP", files); errText != "" {
		return nil, nil, errText
	}
	return files, skipped, ""
}

// ---------- exercises ----------

func (a *app) handleExercises(w http.ResponseWriter, r *http.Request, p string, body map[string]any) bool {
	m := r.Method
	if mm := exerciseRunRe.FindStringSubmatch(p); mm != nil && m == "POST" {
		if r.Header.Get("X-Academy-Development-Proxy") != "" {
			writeJSON(w, 403, map[string]any{"error": "Запуск кода через dev-прокси запрещён"})
			return true
		}
		if !requireLocalOrigin(w, r, "", "Runner доступен только через локальный адрес приложения") {
			return true
		}
		id := mm[1]
		if !a.ct.hasExercise(id) {
			writeJSON(w, 404, map[string]any{"error": "Задание не найдено"})
			return true
		}
		code, codeOK := body["code"].(string)
		mode, _ := body["mode"].(string)
		_, hasStdin := body["stdin"]
		_, hasArgs := body["args"]
		if hasStdin || hasArgs || !codeOK || len(code) > 100000 || (mode != "open" && mode != "full") {
			writeJSON(w, 400, map[string]any{"error": "Некорректный код или режим проверки; стандартный ввод в заданиях не используется."})
			return true
		}
		result := a.runner.Run(r.Context(), id, code, mode, nil, nil)
		historySaved := false
		var historyWarning string
		status, _ := result["status"].(string)
		if status != "Runner Unavailable" && status != "Internal Error" {
			output, _ := result["output"].(string)
			n := execChanges(a.db, `INSERT INTO exercise_attempts(exercise,code,mode,status,output,created) SELECT ?,?,?,?,?,? WHERE (SELECT count(*) FROM exercise_attempts)<?`,
				id, code, mode, status, truncateRunes(output, 100000), nowISO(), maxBackupRows)
			historySaved = n > 0
			if !historySaved {
				historyWarning = "Достигнут предел истории проверок. Этот результат и возможная отметка решения не сохранены. Удалите ненужные попытки и повторите проверку."
			}
		}
		out := map[string]any{}
		for k, v := range result {
			out[k] = v
		}
		out["historySaved"] = historySaved
		if historyWarning != "" {
			out["historyWarning"] = historyWarning
		}
		writeJSON(w, 200, out)
		return true
	}
	if mm := exerciseRe.FindStringSubmatch(p); mm != nil {
		id := mm[1]
		if !a.ct.hasExercise(id) {
			writeJSON(w, 404, map[string]any{"error": "Задание не найдено"})
			return true
		}
		if mm[2] == "" && m == "GET" {
			cursors := r.URL.Query()["before"]
			if len(cursors) > 1 || (len(cursors) == 1 && (!regexp.MustCompile(`^[1-9]\d*$`).MatchString(cursors[0]) || func() bool {
				v, err := strconv.ParseInt(cursors[0], 10, 64)
				return err != nil || v < 1 || v > 9007199254740991
			}())) {
				writeJSON(w, 400, map[string]any{"error": "Некорректный курсор истории"})
				return true
			}
			var rows []map[string]any
			if len(cursors) == 1 {
				cur, _ := strconv.ParseInt(cursors[0], 10, 64)
				rows, _ = queryAll(a.db, `SELECT id,exercise,mode,status,created FROM exercise_attempts WHERE exercise=? AND id<? ORDER BY id DESC LIMIT 50`, id, cur)
			} else {
				rows, _ = queryAll(a.db, `SELECT id,exercise,mode,status,created FROM exercise_attempts WHERE exercise=? ORDER BY id DESC LIMIT 50`, id)
			}
			writeJSON(w, 200, rows)
			return true
		}
		if mm[2] != "" && (m == "GET" || m == "DELETE") {
			num, err := strconv.ParseInt(mm[2], 10, 64)
			if err != nil || num < 1 || num > 9007199254740991 {
				writeJSON(w, 400, map[string]any{"error": "Некорректный идентификатор попытки"})
				return true
			}
			if m == "DELETE" {
				n := execChanges(a.db, `DELETE FROM exercise_attempts WHERE exercise=? AND id=?`, id, num)
				if n == 0 {
					writeJSON(w, 404, map[string]any{"error": "Попытка не найдена"})
					return true
				}
				writeJSON(w, 200, map[string]any{"ok": true})
				return true
			}
			row, _ := queryOne(a.db, `SELECT * FROM exercise_attempts WHERE exercise=? AND id=?`, id, num)
			if row == nil {
				writeJSON(w, 404, map[string]any{"error": "Попытка не найдена"})
				return true
			}
			writeJSON(w, 200, row)
			return true
		}
		return true
	}
	return false
}

// ---------- go dependencies prepare ----------

type dlModule struct {
	name, version, escaped, escapedVersion, modSum, zipSum string
}

var (
	goSumHashRe    = regexp.MustCompile(`^h1:([A-Za-z0-9+/]{43})=$`)
	goVersionRe    = regexp.MustCompile(`^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z][0-9A-Za-z.-]*)?(?:\+incompatible)?$`)
	goModuleNameRe = regexp.MustCompile(`^[-A-Za-z0-9._~+]+(?:/[-A-Za-z0-9._~+]+)*$`)
)

func escapeModulePath(v string) string {
	var b strings.Builder
	for _, c := range v {
		if c >= 'A' && c <= 'Z' {
			b.WriteByte('!')
			b.WriteRune(c + 32)
		} else {
			b.WriteRune(c)
		}
	}
	return b.String()
}

func moduleDownloadPlan(text string) ([]dlModule, int, string) {
	if len(text) > 50000 || !isWellFormed(text) {
		return nil, 0, "Некорректный или слишком большой go.sum."
	}
	entries := map[string]*dlModule{}
	skipped := 0
	for _, line := range strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n") {
		if trim(line) == "" {
			continue
		}
		parts := strings.Fields(line)
		if len(parts) != 3 {
			return nil, 0, "Некорректная строка go.sum."
		}
		name, rawVer, sum := parts[0], parts[1], parts[2]
		isMod := strings.HasSuffix(rawVer, "/go.mod")
		ver := strings.TrimSuffix(rawVer, "/go.mod")
		hm := goSumHashRe.FindStringSubmatch(sum)
		if hm == nil {
			return nil, 0, "Ожидается контрольная сумма h1 в go.sum."
		}
		const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
		last := hm[1][len(hm[1])-1]
		if idx := strings.IndexByte(alphabet, last); idx < 0 || idx%4 != 0 {
			return nil, 0, "Ожидается контрольная сумма h1 в go.sum."
		}
		if !goVersionRe.MatchString(ver) || !strings.Contains(name, ".") || strings.Contains(name, "!") || !goModuleNameRe.MatchString(name) || !validProxyPath(escapeModulePath(name)+"/@v/"+escapeModulePath(ver)+".zip") {
			return nil, 0, "Недопустимый путь или версия модуля в go.sum."
		}
		key := name + "@" + ver
		cur, ok := entries[key]
		if !ok {
			cur = &dlModule{name: name, version: ver, escaped: escapeModulePath(name), escapedVersion: escapeModulePath(ver)}
			entries[key] = cur
		}
		if isMod {
			if cur.modSum != "" && cur.modSum != sum {
				return nil, 0, "В go.sum найдены противоречащие контрольные суммы."
			}
			cur.modSum = sum
		} else {
			if cur.zipSum != "" && cur.zipSum != sum {
				return nil, 0, "В go.sum найдены противоречащие контрольные суммы."
			}
			cur.zipSum = sum
		}
	}
	modules := []dlModule{}
	for _, e := range entries {
		if e.modSum == "" || e.zipSum == "" {
			skipped++
			continue
		}
		modules = append(modules, *e)
	}
	sort.Slice(modules, func(i, j int) bool {
		if modules[i].escaped != modules[j].escaped {
			return modules[i].escaped < modules[j].escaped
		}
		return modules[i].version < modules[j].version
	})
	if len(modules) == 0 {
		return nil, 0, "В go.sum нет модулей с обеими контрольными суммами."
	}
	if len(modules) > 40 {
		return nil, 0, "В go.sum слишком много модулей для одной загрузки (не более 40)."
	}
	paths := map[string]bool{}
	for _, mod := range modules {
		p := strings.ToLower(mod.escaped + "/@v/" + mod.escapedVersion)
		if paths[p] {
			return nil, 0, "Пути модулей конфликтуют без учёта регистра."
		}
		paths[p] = true
	}
	return modules, skipped, ""
}

func allowedDownloadURL(raw string, redirect bool) bool {
	u, err := url.Parse(raw)
	if err != nil {
		return false
	}
	if u.Scheme != "https" || u.User != nil || u.Fragment != "" || (u.Port() != "" && u.Port() != "443") {
		return false
	}
	if u.Hostname() == "proxy.golang.org" {
		return u.RawQuery == ""
	}
	return redirect && u.Hostname() == "storage.googleapis.com" && strings.HasPrefix(u.Path, "/proxy-golang-org-prod/")
}

func downloadFixed(ctx context.Context, rawURL string, maxBytes int) ([]byte, string) {
	if !allowedDownloadURL(rawURL, false) {
		return nil, "Недопустимый адрес proxy."
	}
	current := rawURL
	for redirects := 0; redirects <= 3; redirects++ {
		data, redirect, errText := getOnce(ctx, current, maxBytes)
		if errText == "" {
			return data, ""
		}
		if redirect == "" {
			return nil, errText
		}
		base, err := url.Parse(current)
		if err != nil {
			return nil, "Некорректное перенаправление proxy."
		}
		ref, err := url.Parse(redirect)
		if err != nil {
			return nil, "Некорректное перенаправление proxy."
		}
		next := base.ResolveReference(ref).String()
		if !allowedDownloadURL(next, true) {
			return nil, "Перенаправление на недоверенный адрес запрещено."
		}
		current = next
	}
	return nil, "Слишком много перенаправлений proxy."
}

func getOnce(ctx context.Context, rawURL string, maxBytes int) ([]byte, string, string) {
	reqCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, "", "Не удалось подключиться к Go proxy."
	}
	req.Header.Set("Accept-Encoding", "identity")
	req.Header.Set("User-Agent", "GoBackendAcademy/1")
	client := &http.Client{}
	resp, err := client.Do(req)
	if err != nil {
		if reqCtx.Err() == context.DeadlineExceeded && ctx.Err() == nil {
			return nil, "", "Превышено время загрузки."
		}
		return nil, "", "Не удалось подключиться к Go proxy."
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 && resp.StatusCode < 400 {
		loc := resp.Header.Get("Location")
		_, _ = io.Copy(io.Discard, resp.Body)
		return nil, loc, ""
	}
	if resp.StatusCode != 200 {
		_, _ = io.Copy(io.Discard, resp.Body)
		return nil, "", fmt.Sprintf("Proxy вернул HTTP %d.", resp.StatusCode)
	}
	if enc := resp.Header.Get("Content-Encoding"); enc != "" && enc != "identity" {
		return nil, "", "Недопустимое сжатие HTTP."
	}
	if cl := resp.Header.Get("Content-Length"); cl != "" {
		n, err := strconv.ParseInt(cl, 10, 64)
		if err != nil || n < 0 || n > int64(maxBytes) {
			return nil, "", "Размер ответа proxy превышает лимит."
		}
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, int64(maxBytes)+1))
	if err != nil {
		return nil, "", "Ошибка при чтении ответа proxy."
	}
	if len(data) > maxBytes {
		return nil, "", "Размер ответа proxy превышает лимит."
	}
	return data, "", ""
}

func hashListGo(rows [][2]string) string {
	sorted := append([][2]string{}, rows...)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i][0] < sorted[j][0] })
	h := sha256.New()
	for _, r := range sorted {
		fmt.Fprintf(h, "%s  %s\n", r[1], r[0])
	}
	return "h1:" + base64.StdEncoding.EncodeToString(h.Sum(nil))
}

func sha256Hex(b []byte) string { sum := sha256.Sum256(b); return hex.EncodeToString(sum[:]) }

func moduleZipHash(data []byte, module, version string, budgetFiles, budgetBytes *int) (string, string) {
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return "", "Некорректный ZIP модуля."
	}
	prefix := module + "@" + version + "/"
	rows := [][2]string{}
	seen := map[string]bool{}
	for _, f := range zr.File {
		name := f.Name
		relative := ""
		if strings.HasPrefix(name, prefix) {
			relative = name[len(prefix):]
		}
		mode := (f.ExternalAttrs >> 16) & 0xf000
		nonASCII := false
		for _, c := range []byte(name) {
			if c > 0x7f {
				nonASCII = true
			}
		}
		bad := relative == "" || len(name) > 1024 || strings.ContainsAny(name, "\n\r\x00") || strings.HasSuffix(relative, "/") || strings.Contains(name, "\\") || (mode != 0 && mode != 0x8000) || f.Flags&1 != 0 || (nonASCII && f.Flags&0x800 == 0)
		if !bad {
			for _, part := range strings.Split(relative, "/") {
				if part == "" || part == "." || part == ".." {
					bad = true
				}
			}
		}
		if bad {
			return "", "Недопустимое содержимое ZIP модуля."
		}
		lower := strings.ToLower(name)
		if seen[lower] {
			return "", "Повторяющиеся имена в ZIP модуля."
		}
		seen[lower] = true
		*budgetFiles++
		*budgetBytes += int(f.UncompressedSize64)
		if *budgetFiles > 5000 || *budgetBytes > 32*1024*1024 {
			return "", "Распакованный ZIP модуля превышает лимит."
		}
		rc, err := f.Open()
		if err != nil {
			return "", "Не удалось прочитать ZIP модуля."
		}
		content, err := io.ReadAll(rc)
		_ = rc.Close()
		if err != nil {
			return "", "Не удалось прочитать ZIP модуля."
		}
		rows = append(rows, [2]string{name, sha256Hex(content)})
	}
	if len(rows) == 0 {
		return "", "Пустой ZIP модуля."
	}
	return hashListGo(rows), ""
}

func (a *app) prepareGoDependencies(ctx context.Context, goSum any) (map[string]any, int, string) {
	text, _ := goSum.(string)
	modules, skipped, errText := moduleDownloadPlan(text)
	if errText != "" {
		return nil, 400, errText
	}
	a.mu.Lock()
	if a.depBusy {
		a.mu.Unlock()
		return nil, 503, "Другая загрузка зависимостей уже выполняется."
	}
	a.depBusy = true
	a.mu.Unlock()
	defer func() {
		a.mu.Lock()
		a.depBusy = false
		a.mu.Unlock()
	}()

	ctx, cancel := context.WithTimeout(ctx, 120*time.Second)
	defer cancel()

	files := []any{}
	budgetFiles, budgetBytes := 0, 0
	total := 0
	for _, mod := range modules {
		for _, ext := range []string{"mod", "info", "zip"} {
			if ctx.Err() != nil {
				return nil, 503, "Загрузка отменена или превысила время."
			}
			path := mod.escaped + "/@v/" + mod.escapedVersion + "." + ext
			segments := strings.Split(path, "/")
			for i := range segments {
				segments[i] = url.PathEscape(segments[i])
			}
			dlURL := "https://proxy.golang.org/" + strings.Join(segments, "/")
			maxBytes := 5 * 1024 * 1024
			if remaining := 8*1024*1024 - total; remaining < maxBytes {
				maxBytes = remaining
			}
			if ext != "zip" && 65536 < maxBytes {
				maxBytes = 65536
			}
			if maxBytes <= 0 {
				return nil, 503, "Размер набора зависимостей превышает лимит."
			}
			data, errText := downloadFixed(ctx, dlURL, maxBytes)
			if errText != "" {
				return nil, 503, errText
			}
			if ctx.Err() != nil {
				return nil, 503, "Загрузка отменена или превысила время."
			}
			total += len(data)
			if ext == "mod" {
				if got := hashListGo([][2]string{{"go.mod", sha256Hex(data)}}); got != mod.modSum {
					return nil, 503, fmt.Sprintf("Контрольная сумма go.mod не совпала: %s %s.", mod.name, mod.version)
				}
			}
			if ext == "zip" {
				got, herr := moduleZipHash(data, mod.name, mod.version, &budgetFiles, &budgetBytes)
				if herr != "" {
					return nil, 503, herr
				}
				if got != mod.zipSum {
					return nil, 503, fmt.Sprintf("Контрольная сумма ZIP не совпала: %s %s.", mod.name, mod.version)
				}
			}
			if ext == "info" {
				var info map[string]any
				if json.Unmarshal(data, &info) != nil || info["Version"] != mod.version {
					return nil, 503, "Версия ответа proxy не совпадает с запрошенной."
				}
			}
			files = append(files, map[string]any{"path": path, "data": base64.StdEncoding.EncodeToString(data)})
		}
	}
	if ctx.Err() != nil {
		return nil, 503, "Загрузка отменена или превысила время."
	}
	proxy := map[string]any{"version": 1, "files": files}
	if msg := validateModuleProxy(proxy); msg != "" {
		return nil, 503, msg
	}
	return map[string]any{"proxy": proxy, "modules": len(modules), "skipped": skipped, "total": total}, 200, ""
}

var _ = os.Getenv
