package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
)

func asSlice(v any) []any {
	if s, ok := v.([]any); ok {
		return s
	}
	return nil
}

// runSelfCheck boots the whole application against a throwaway data
// directory and exercises the core HTTP surface the way
// scripts/check-installation.js does for the Node.js build: static UI,
// health, catalog, SQL sandbox, project creation and a backup round-trip.
// The Windows installer runs `<exe> --check` before installing, so the
// delivery verifies itself without needing Node.js on the target machine.
func runSelfCheck() int {
	dir, err := os.MkdirTemp("", "academy-go-check-")
	if err != nil {
		fmt.Fprintln(os.Stderr, "Проверка: не удалось создать временный каталог:", err)
		return 1
	}
	defer os.RemoveAll(dir)

	ct, err := loadContent()
	if err != nil {
		fmt.Fprintln(os.Stderr, "Проверка: контент не загружен:", err)
		return 1
	}
	dataDir := filepath.Join(dir, "data")
	app, err := newApp(filepath.Join(dataDir, "academy.db"), dataDir, ct, instanceIdentity(dataDir), func() {})
	if err != nil {
		fmt.Fprintln(os.Stderr, "Проверка: приложение не создано:", err)
		return 1
	}
	defer func() {
		app.closeLabs()
		_ = app.db.Close()
	}()
	srv := httptest.NewServer(app)
	defer srv.Close()

	fail := func(format string, args ...any) int {
		fmt.Fprintln(os.Stderr, "Проверка не пройдена: "+fmt.Sprintf(format, args...))
		return 1
	}
	do := func(method, path string, body []byte) (int, []byte) {
		var rdr io.Reader
		if body != nil {
			rdr = bytes.NewReader(body)
		}
		req, err := http.NewRequest(method, srv.URL+path, rdr)
		if err != nil {
			return 0, nil
		}
		req.Header.Set("Origin", srv.URL)
		if body != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			return 0, nil
		}
		defer resp.Body.Close()
		data, _ := io.ReadAll(resp.Body)
		return resp.StatusCode, data
	}
	decode := func(data []byte) map[string]any {
		m := map[string]any{}
		_ = json.Unmarshal(data, &m)
		return m
	}

	if status, body := do("GET", "/", nil); status != 200 || !strings.Contains(strings.ToLower(string(body)), "<html") {
		return fail("главная страница вернула статус %d", status)
	}
	if _, body := do("GET", "/api/health", nil); decode(body)["name"] != "go-backend-academy" {
		return fail("health не подтверждает имя приложения")
	}
	if _, body := do("GET", "/api/catalog", nil); len(asSlice(decode(body)["lessons"])) == 0 {
		return fail("каталог пуст")
	}
	sqlBody, _ := json.Marshal(map[string]any{"query": "SELECT 42 AS value"})
	_, sqlRespBody := do("POST", "/api/sql/run", sqlBody)
	sqlRows := asSlice(decode(sqlRespBody)["rows"])
	if len(sqlRows) != 1 || fmt.Sprint(asSlice(sqlRows[0])) != "[42]" {
		return fail("SQL-песочница вернула неожиданный результат: %s", string(sqlRespBody))
	}
	files := []map[string]any{{"path": "main.go", "content": "package main\n"}}
	createBody, _ := json.Marshal(map[string]any{"title": "Проверка установки", "files": files})
	status, body := do("POST", "/api/go-projects", createBody)
	if status != 201 {
		return fail("создание проекта вернуло статус %d: %s", status, string(body))
	}
	projectID, _ := decode(body)["id"].(string)
	if projectID == "" {
		return fail("созданный проект без идентификатора")
	}
	_, genBody := do("GET", "/api/backup/generation", nil)
	generation, _ := decode(genBody)["generation"].(string)
	_, backupBody := do("GET", "/api/backup", nil)
	var backupRaw map[string]any
	if err := json.Unmarshal(backupBody, &backupRaw); err != nil {
		return fail("резервная копия не разбирается: %v", err)
	}
	foundProject := false
	if data, ok := backupRaw["data"].(map[string]any); ok {
		if projects, ok := data["go_projects"].([]any); ok {
			for _, p := range projects {
				if pm, ok := p.(map[string]any); ok && pm["id"] == projectID {
					foundProject = true
				}
			}
		}
	}
	if !foundProject {
		return fail("проект отсутствует в резервной копии")
	}
	req, _ := http.NewRequest("POST", srv.URL+"/api/backup/import", bytes.NewReader(backupBody))
	req.Header.Set("Origin", srv.URL)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-academy-data-generation", generation)
	resp, err := http.DefaultClient.Do(req)
	if err != nil || resp.StatusCode != 200 {
		status := 0
		if resp != nil {
			status = resp.StatusCode
		}
		return fail("импорт резервной копии вернул статус %d", status)
	}
	resp.Body.Close()
	if _, body := do("GET", "/api/go-projects/"+projectID, nil); len(asSlice(decode(body)["files"])) != 1 {
		return fail("проект не читается после восстановления копии")
	}
	fmt.Println("Проверка локального сервера, интерфейса, SQLite, SQL-песочницы и резервной копии пройдена во временном каталоге. Docker, Go toolchain пользователя, браузер и Windows этой проверкой не подтверждаются.")
	return 0
}
