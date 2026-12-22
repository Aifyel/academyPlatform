package main

import (
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
)

var backupSchema = []struct {
	table string
	cols  []string
}{
	{"progress", []string{"lesson", "completed", "quiz_passed", "updated"}},
	{"lesson_quiz_passes", []string{"lesson", "revision", "passed_at"}},
	{"lesson_quiz_attempts", []string{"id", "lesson", "snapshot", "bytes", "created"}},
	{"drafts", []string{"exercise", "code", "version", "updated"}},
	{"notes", []string{"lesson", "text", "updated"}},
	{"bookmarks", []string{"lesson"}},
	{"reviews", []string{"lesson", "due", "interval_index", "revision"}},
	{"review_events", []string{"id", "lesson", "action", "due_before", "interval_before", "due_after", "interval_after", "revision", "created"}},
	{"settings", []string{"key", "value"}},
	{"exercise_attempts", []string{"id", "exercise", "code", "mode", "status", "output", "created"}},
	{"design_solutions", []string{"id", "title", "diagram", "version", "updated"}},
	{"daily_plans", []string{"date", "minutes", "items", "version", "updated"}},
	{"diagnostic_attempts", []string{"id", "module", "snapshot", "created"}},
	{"exam_sessions", []string{"id", "snapshot", "answers", "status", "version", "created", "updated", "deadline", "finished_reason"}},
	{"go_projects", []string{"id", "title", "files", "version", "created", "updated"}},
	{"go_project_modules", []string{"project_id", "proxy"}},
	{"project_attempts", []string{"id", "project_id", "project_title", "assignment_id", "assignment_title", "files", "status", "message", "output", "created"}},
	{"project_attempt_modules", []string{"attempt_id", "proxy"}},
	{"sql_attempts", []string{"id", "assignment_id", "assignment_title", "query", "status", "message", "created"}},
	{"sql_assignment_drafts", []string{"assignment_id", "query", "version", "updated"}},
	{"practice_completions", []string{"id", "kind", "assignment_id", "assignment_title", "attempt_id", "completed"}},
	{"design_case_drafts", []string{"case_id", "case_snapshot", "content", "version", "updated"}},
	{"design_case_attempts", []string{"id", "case_id", "case_snapshot", "content", "design_title", "diagram", "draft_version", "created"}},
	{"flashcards", []string{"id", "front", "back", "lesson", "due", "interval_index", "version", "created", "updated"}},
	{"flashcard_events", []string{"id", "card_id", "front", "action", "due_before", "due_after", "interval_before", "interval_after", "card_version", "created"}},
}

func rowToMap(cols []string, vals []any) map[string]any {
	m := make(map[string]any, len(cols))
	for i, c := range cols {
		switch v := vals[i].(type) {
		case []byte:
			m[c] = string(v)
		case nil:
			m[c] = nil
		default:
			m[c] = v
		}
	}
	return m
}

func exportBackup(db *sql.DB) (map[string]any, error) {
	data := map[string]any{}
	for _, t := range backupSchema {
		rows, err := db.Query(fmt.Sprintf("SELECT %s FROM %s", strings.Join(t.cols, ","), t.table))
		if err != nil {
			return nil, err
		}
		list := []map[string]any{}
		for rows.Next() {
			vals := make([]any, len(t.cols))
			ptrs := make([]any, len(t.cols))
			for i := range vals {
				ptrs[i] = &vals[i]
			}
			if err := rows.Scan(ptrs...); err != nil {
				rows.Close()
				return nil, err
			}
			list = append(list, rowToMap(t.cols, vals))
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return nil, err
		}
		data[t.table] = list
	}
	return map[string]any{
		"format": "go-backend-academy", "version": 18,
		"exportedAt": isoNow(), "data": data,
	}, nil
}

func serializeBackup(db *sql.DB, ct *content) (string, error) {
	backup, err := exportBackup(db)
	if err != nil {
		return "", err
	}
	if _, err := validateBackup(backup, ct); err != nil {
		return "", err
	}
	raw := marshalJSON(backup)
	if len(raw) > maxBackupBytes {
		return "", fmt.Errorf("JSON-копия превышает допустимый размер.")
	}
	return raw, nil
}

var sqlAttemptStatuses = map[string]bool{"Accepted": true, "Wrong Answer": true, "Query Error": true, "Time Limit Exceeded": true}
var projectAttemptStatuses = map[string]bool{"Accepted": true, "Wrong Answer": true, "Compilation Error": true, "Runtime Error": true, "Time Limit Exceeded": true}

func validatePracticeCompletionRow(row map[string]any) bool {
	kind, _ := row["kind"].(string)
	aid, _ := row["assignment_id"].(string)
	title, _ := row["assignment_title"].(string)
	attemptID, _ := row["attempt_id"].(string)
	if (kind != "project" && kind != "sql") || !lessonIDRe.MatchString(aid) || row["id"] != kind+":"+aid {
		return false
	}
	maxTitle := 20000
	if kind == "sql" {
		maxTitle = 100
	}
	if trim(title) == "" || len(title) > maxTitle || !isWellFormed(title) || !validUUID(attemptID) {
		return false
	}
	return validTimestamp(row["completed"]) && len(asString(row["completed"])) <= 40
}

func completionForAttempt(kind string, a map[string]any) map[string]any {
	row := map[string]any{
		"id": kind + ":" + asString(a["assignment_id"]), "kind": kind,
		"assignment_id": a["assignment_id"], "assignment_title": a["assignment_title"],
		"attempt_id": a["id"], "completed": a["created"],
	}
	if a["status"] == "Accepted" && validatePracticeCompletionRow(row) {
		return row
	}
	return nil
}

func validateSQLAttemptRow(a map[string]any) bool {
	id, _ := a["id"].(string)
	aid, _ := a["assignment_id"].(string)
	title, _ := a["assignment_title"].(string)
	query, _ := a["query"].(string)
	status, _ := a["status"].(string)
	msg, _ := a["message"].(string)
	return validUUID(id) && lessonIDRe.MatchString(aid) && trim(title) != "" && len(title) <= 100 && isWellFormed(title) &&
		len(query) <= 10000 && isWellFormed(query) && regexp.MustCompile(`(?i)^\s*(SELECT|WITH)\b`).MatchString(query) &&
		sqlAttemptStatuses[status] && len(msg) <= 1000 && validTimestamp(a["created"])
}

func validateProjectAttemptRow(row map[string]any) bool {
	id, _ := row["id"].(string)
	pid, _ := row["project_id"].(string)
	aid, _ := row["assignment_id"].(string)
	title, _ := row["assignment_title"].(string)
	ptitle, _ := row["project_title"].(string)
	filesStr, _ := row["files"].(string)
	status, _ := row["status"].(string)
	msg, _ := row["message"].(string)
	output, _ := row["output"].(string)
	if !validUUID(id) || !validUUID(pid) || !lessonIDRe.MatchString(aid) || trim(title) == "" || len(title) > 20000 || !isWellFormed(title) {
		return false
	}
	if len(filesStr) > 650000 {
		return false
	}
	var files []map[string]any
	if json.Unmarshal([]byte(filesStr), &files) != nil {
		return false
	}
	if validateGoProject(ptitle, files) != "" {
		return false
	}
	return projectAttemptStatuses[status] && len(msg) <= 1000 && len(output) <= 20000 && isWellFormed(output) && validTimestamp(row["created"])
}

var reservedNameRe = regexp.MustCompile(`(?i)^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$`)

func validProjectPath(path string, goOnly bool) bool {
	if len(path) > 160 || len(path) < 4 || strings.Contains(path, "\\") {
		return false
	}
	parts := strings.Split(path, "/")
	if len(parts) > 6 {
		return false
	}
	for _, x := range parts {
		if x == "" || len(x) > 64 || reservedNameRe.MatchString(x) {
			return false
		}
	}
	dirOK := regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_-]*$`)
	for _, x := range parts[:len(parts)-1] {
		if !dirOK.MatchString(x) {
			return false
		}
	}
	name := parts[len(parts)-1]
	if goOnly {
		return regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_-]*\.go$`).MatchString(name)
	}
	if name == "go.mod" || name == "go.sum" {
		return true
	}
	if regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_-]*\.go$`).MatchString(name) {
		return true
	}
	return regexp.MustCompile(`^[A-Za-z0-9_][A-Za-z0-9_.-]*\.(sql|json|ya?ml|txt|md|html|css|tmpl)$`).MatchString(name)
}

func validateGoProject(title string, files []map[string]any) string {
	if trim(title) == "" || len(title) > 100 || !isWellFormed(title) {
		return "Укажите название проекта (до 100 символов)."
	}
	if len(files) < 1 || len(files) > 40 {
		return "В проекте должно быть от 1 до 40 файлов."
	}
	seen := map[string]bool{}
	total := 0
	hasGo := false
	for _, f := range files {
		path, _ := f["path"].(string)
		contentVal, _ := f["content"].(string)
		_, hasContent := f["content"]
		if !validProjectPath(path, false) || !hasContent || !isWellFormed(contentVal) {
			return "Некорректный путь или содержимое файла."
		}
		key := strings.ToLower(path)
		if seen[key] {
			return "Пути файлов не должны совпадать с учётом регистра Windows."
		}
		seen[key] = true
		if len(contentVal) > 50000 {
			return "Файл превышает 50 000 байт UTF-8."
		}
		total += len(contentVal)
		if total > 100000 {
			return "Содержимое проекта превышает 100 000 байт UTF-8."
		}
		if validProjectPath(path, true) {
			hasGo = true
		}
	}
	if !hasGo {
		return "В проекте нужен хотя бы один файл .go."
	}
	return ""
}

func validProjectRunTarget(target string, files []map[string]any) bool {
	targets := projectRunTargets(files)
	for _, t := range targets {
		if t == target {
			return true
		}
	}
	return false
}

func projectRunTargets(files []map[string]any) []string {
	set := map[string]bool{".": true}
	var nested []string
	for _, f := range files {
		p, _ := f["path"].(string)
		if strings.HasSuffix(p, "/go.mod") && validProjectPath(p, false) {
			nested = append(nested, strings.TrimSuffix(p, "/go.mod"))
		}
	}
	for _, f := range files {
		p, _ := f["path"].(string)
		if !validProjectPath(p, true) {
			continue
		}
		skip := false
		for _, d := range nested {
			if strings.HasPrefix(p, d+"/") {
				skip = true
			}
		}
		if skip {
			continue
		}
		if idx := strings.LastIndex(p, "/"); idx > 0 {
			set["./"+p[:idx]] = true
		}
	}
	out := []string{"."}
	for t := range set {
		if t != "." {
			out = append(out, t)
		}
	}
	return out
}

func validProxyPath(path string) bool {
	if len(path) > 600 || strings.Contains(path, "\\") || !isWellFormed(path) {
		return false
	}
	parts := strings.Split(path, "/")
	if len(parts) < 3 || len(parts) > 20 || parts[len(parts)-2] != "@v" {
		return false
	}
	segRe := regexp.MustCompile(`^[-A-Za-z0-9_!~+.]+$`)
	for _, x := range parts[:len(parts)-2] {
		if x == "" || len(x) > 120 || !segRe.MatchString(x) || x == "." || x == ".." || strings.HasSuffix(x, ".") || reservedNameRe.MatchString(x) {
			return false
		}
	}
	name := parts[len(parts)-1]
	if len(name) > 150 {
		return false
	}
	if name == "list" {
		return true
	}
	return regexp.MustCompile(`^v[-A-Za-z0-9_!~+.]+[.](mod|info|zip)$`).MatchString(name) && !strings.Contains(name, "..") && !reservedNameRe.MatchString(name)
}

func base64DecodedSize(v string) int {
	if len(v)%4 != 0 {
		return -1
	}
	if len(v) > (5*1024*1024+2)/3*4 {
		return -1
	}
	if !regexp.MustCompile(`^[A-Za-z0-9+/]*={0,2}$`).MatchString(v) {
		return -1
	}
	decoded, err := base64.StdEncoding.DecodeString(v)
	if err != nil {
		return -1
	}
	return len(decoded)
}

func validateModuleProxy(proxy map[string]any) string {
	if proxy == nil || len(proxy) != 2 || proxy["version"] != float64(1) {
		return "Некорректный набор файлов локального Go proxy."
	}
	files, ok := proxy["files"].([]any)
	if !ok || len(files) < 1 || len(files) > 512 {
		return "Некорректный набор файлов локального Go proxy."
	}
	total := 0
	seen := map[string]bool{}
	dirs := map[string]string{}
	for _, fRaw := range files {
		f, ok := fRaw.(map[string]any)
		if !ok || len(f) != 2 {
			return "Недопустимый путь в локальном Go proxy."
		}
		path, _ := f["path"].(string)
		data, _ := f["data"].(string)
		if !validProxyPath(path) {
			return "Недопустимый путь в локальном Go proxy."
		}
		n := base64DecodedSize(data)
		if n < 0 || n > 5*1024*1024 {
			return "Недопустимое содержимое или размер локального Go proxy."
		}
		total += n
		if total > 8*1024*1024 {
			return "Недопустимое содержимое или размер локального Go proxy."
		}
		key := strings.ToLower(path)
		if seen[key] {
			return "Повторяющиеся пути локального Go proxy."
		}
		seen[key] = true
		parts := strings.Split(path, "/")
		dir := ""
		for _, part := range parts[:len(parts)-1] {
			if dir != "" {
				dir += "/"
			}
			dir += part
			folded := strings.ToLower(dir)
			if prior, exists := dirs[folded]; exists && prior != dir {
				return "Регистр каталогов локального Go proxy неоднозначен."
			}
			dirs[folded] = dir
		}
	}
	return ""
}

func numVal(row map[string]any, key string) float64 {
	switch v := row[key].(type) {
	case float64:
		return v
	case int64:
		return float64(v)
	case int:
		return float64(v)
	default:
		return -1
	}
}

func isSafeInt(v float64) bool {
	return v == float64(int64(v)) && v >= -9007199254740991 && v <= 9007199254740991
}

func validateBackup(backup map[string]any, ct *content) (map[string][]map[string]any, error) {
	fail := func(m string) (map[string][]map[string]any, error) { return nil, fmt.Errorf("%s", m) }
	if backup == nil || backup["format"] != "go-backend-academy" {
		return fail("Неподдерживаемый формат или версия копии")
	}
	verF := numVal(backup, "version")
	if verF != float64(int64(verF)) || verF < 1 || verF > 18 {
		return fail("Неподдерживаемый формат или версия копии")
	}
	version := int(verF)
	dataRaw, ok := backup["data"].(map[string]any)
	if !ok {
		return fail("Неподдерживаемый формат или версия копии")
	}
	get := func(table string) []map[string]any {
		if v, ok := dataRaw[table]; ok {
			if arr, ok := v.([]map[string]any); ok {
				return arr
			}
			if arr, ok := v.([]any); ok {
				out := []map[string]any{}
				for _, item := range arr {
					if m, ok := item.(map[string]any); ok {
						out = append(out, m)
					} else {
						out = append(out, nil)
					}
				}
				return out
			}
		}
		return nil
	}
	if version == 1 && dataRaw["exercise_attempts"] == nil {
		dataRaw["exercise_attempts"] = []any{}
	}
	if version < 3 && dataRaw["design_solutions"] == nil {
		dataRaw["design_solutions"] = []any{}
	}
	if version < 4 && dataRaw["daily_plans"] == nil {
		dataRaw["daily_plans"] = []any{}
	}
	if version < 5 && dataRaw["diagnostic_attempts"] == nil {
		dataRaw["diagnostic_attempts"] = []any{}
	}
	if version < 6 && dataRaw["exam_sessions"] == nil {
		dataRaw["exam_sessions"] = []any{}
	}
	if version < 7 {
		if arr, ok := dataRaw["reviews"].([]any); ok {
			for _, item := range arr {
				if m, ok := item.(map[string]any); ok {
					m["revision"] = float64(0)
				}
			}
		}
		dataRaw["review_events"] = []any{}
	}
	if version < 8 {
		if arr, ok := dataRaw["exam_sessions"].([]any); ok {
			for _, item := range arr {
				if m, ok := item.(map[string]any); ok {
					m["deadline"] = nil
					if m["status"] == "completed" {
						m["finished_reason"] = "submitted"
					} else {
						m["finished_reason"] = nil
					}
				}
			}
		}
	}
	if version < 9 && dataRaw["go_projects"] == nil {
		dataRaw["go_projects"] = []any{}
	}
	if version < 10 && dataRaw["project_attempts"] == nil {
		dataRaw["project_attempts"] = []any{}
	}
	if version < 11 {
		if dataRaw["sql_attempts"] == nil {
			dataRaw["sql_attempts"] = []any{}
		}
		if dataRaw["sql_assignment_drafts"] == nil {
			dataRaw["sql_assignment_drafts"] = []any{}
		}
	}
	if version < 12 {
		projects := get("project_attempts")
		sqlAtts := get("sql_attempts")
		var comps []any
		seen := map[string]bool{}
		type cand struct {
			row  map[string]any
			kind string
		}
		var cands []cand
		for _, a := range projects {
			if a != nil && validateProjectAttemptRow(a) {
				if c := completionForAttempt("project", a); c != nil {
					cands = append(cands, cand{c, "project"})
				}
			}
		}
		for _, a := range sqlAtts {
			if a != nil && validateSQLAttemptRow(a) {
				if c := completionForAttempt("sql", a); c != nil {
					cands = append(cands, cand{c, "sql"})
				}
			}
		}
		// sort by completed then attempt_id
		for i := 0; i < len(cands); i++ {
			for j := i + 1; j < len(cands); j++ {
				ci, cj := asString(cands[i].row["completed"]), asString(cands[j].row["completed"])
				if cj < ci || (cj == ci && asString(cands[j].row["attempt_id"]) < asString(cands[i].row["attempt_id"])) {
					cands[i], cands[j] = cands[j], cands[i]
				}
			}
		}
		for _, cand := range cands {
			id := asString(cand.row["id"])
			if seen[id] {
				continue
			}
			seen[id] = true
			comps = append(comps, cand.row)
		}
		dataRaw["practice_completions"] = comps
	}
	if version < 13 {
		if dataRaw["design_case_drafts"] == nil {
			dataRaw["design_case_drafts"] = []any{}
		}
		if dataRaw["design_case_attempts"] == nil {
			dataRaw["design_case_attempts"] = []any{}
		}
	}
	if version < 14 {
		if dataRaw["flashcards"] == nil {
			dataRaw["flashcards"] = []any{}
		}
		if dataRaw["flashcard_events"] == nil {
			dataRaw["flashcard_events"] = []any{}
		}
	}
	if version < 15 {
		dataRaw["project_attempt_modules"] = []any{}
	}
	if version < 16 {
		dataRaw["go_project_modules"] = []any{}
	}
	if version < 17 {
		dataRaw["lesson_quiz_passes"] = []any{}
	}
	if version < 18 {
		dataRaw["lesson_quiz_attempts"] = []any{}
	}

	lessonKnown := func(id string) bool { return ct.lessonByID[id] != nil }
	exerciseKnown := func(id string) bool { return id == "playground" || ct.exerciseIDs[id] }

	tables := map[string][]map[string]any{}
	for _, t := range backupSchema {
		rows := get(t.table)
		if rows == nil || len(rows) > maxBackupRows {
			return fail(fmt.Sprintf("Некорректная таблица %s", t.table))
		}
		tables[t.table] = rows
		ids := map[any]bool{}
		first := t.cols[0]
		for _, row := range rows {
			if row == nil {
				return fail(fmt.Sprintf("Некорректная запись %s", t.table))
			}
			for _, c := range t.cols {
				if _, has := row[c]; !has {
					return fail(fmt.Sprintf("Некорректная запись %s", t.table))
				}
			}
			var idAny any
			if t.table == "exercise_attempts" || t.table == "review_events" {
				idF := numVal(row, first)
				if idF < 1 || !isSafeInt(idF) {
					return fail(fmt.Sprintf("Повторяющийся или неверный идентификатор в %s", t.table))
				}
				idAny = int64(idF)
			} else {
				s, isStr := row[first].(string)
				if !isStr {
					return fail(fmt.Sprintf("Повторяющийся или неверный идентификатор в %s", t.table))
				}
				idAny = s
			}
			if ids[idAny] {
				return fail(fmt.Sprintf("Повторяющийся или неверный идентификатор в %s", t.table))
			}
			ids[idAny] = true
			id, _ := row[first].(string)
			switch t.table {
			case "progress", "notes", "bookmarks", "reviews":
				if !lessonKnown(id) {
					return fail(fmt.Sprintf("Неизвестная глава %s; импорт отменён", id))
				}
			}
			if t.table == "lesson_quiz_attempts" {
				if !validQuizAttemptRow(row) || !lessonKnown(asString(row["lesson"])) {
					return fail("Некорректная история мини-теста")
				}
			}
			if t.table == "lesson_quiz_passes" {
				if !isSafeInt(numVal(row, "revision")) || numVal(row, "revision") < 1 || !validTimestamp(row["passed_at"]) {
					return fail("Некорректная отметка версии мини-теста")
				}
				if !lessonKnown(id) {
					return fail(fmt.Sprintf("Неизвестная глава %s; импорт отменён", id))
				}
			}
			if t.table == "progress" {
				if (numVal(row, "completed") != 0 && numVal(row, "completed") != 1) || (numVal(row, "quiz_passed") != 0 && numVal(row, "quiz_passed") != 1) || !validTimestamp(row["updated"]) {
					return fail("Некорректный прогресс")
				}
			}
			if t.table == "drafts" {
				if !exerciseKnown(id) {
					return fail(fmt.Sprintf("Неизвестное упражнение %s; импорт отменён", id))
				}
				code, _ := row["code"].(string)
				if len(code) > 100000 || !isSafeInt(numVal(row, "version")) || numVal(row, "version") < 1 || !validTimestamp(row["updated"]) {
					return fail("Некорректный черновик")
				}
			}
			if t.table == "notes" {
				txt, _ := row["text"].(string)
				if len(txt) > 100000 || !validTimestamp(row["updated"]) {
					return fail("Некорректная заметка")
				}
			}
			if t.table == "reviews" {
				iv := numVal(row, "interval_index")
				if !validTimestamp(row["due"]) || iv != float64(int64(iv)) || iv < 0 || iv > 6 || !isSafeInt(numVal(row, "revision")) || numVal(row, "revision") < 0 {
					return fail("Некорректное повторение")
				}
			}
			if t.table == "review_events" {
				lesson, _ := row["lesson"].(string)
				action, _ := row["action"].(string)
				okAction := action == "remembered" || action == "forgot" || action == "postpone1" || action == "postpone7" || action == "reset"
				ib, ia := numVal(row, "interval_before"), numVal(row, "interval_after")
				if !lessonKnown(lesson) || !okAction || !validTimestamp(row["due_before"]) || !validTimestamp(row["due_after"]) || !validTimestamp(row["created"]) || ib < 0 || ib > 6 || ia < 0 || ia > 6 || !isSafeInt(numVal(row, "revision")) || numVal(row, "revision") < 1 {
					return fail("Некорректная история повторений")
				}
			}
			if t.table == "sql_assignment_drafts" {
				q, _ := row["query"].(string)
				if !lessonIDRe.MatchString(id) || len(q) > 10000 || !isWellFormed(q) || !isSafeInt(numVal(row, "version")) || numVal(row, "version") < 1 || !validTimestamp(row["updated"]) {
					return fail("Некорректный SQL-черновик в копии")
				}
			}
			if t.table == "flashcards" && !validFlashcardRow(row) {
				return fail("Некорректная карточка в копии")
			}
			if t.table == "flashcard_events" && !validFlashcardEventRow(row) {
				return fail("Некорректная история карточек в копии")
			}
			if t.table == "design_case_drafts" && !validCaseDraftRow(row) {
				return fail("Некорректный черновик System Design в копии")
			}
			if t.table == "design_case_attempts" && !validCaseAttemptRow(row) {
				return fail("Некорректная попытка System Design в копии")
			}
			if t.table == "practice_completions" && !validatePracticeCompletionRow(row) {
				return fail("Некорректный практический прогресс в копии")
			}
			if t.table == "sql_attempts" && !validateSQLAttemptRow(row) {
				return fail("Некорректная SQL-попытка в копии")
			}
			if t.table == "project_attempt_modules" || t.table == "go_project_modules" {
				proxyStr, _ := row["proxy"].(string)
				if len(proxyStr) > maxProxyHistory {
					return fail("Некорректный набор модулей в копии")
				}
				var proxy map[string]any
				if json.Unmarshal([]byte(proxyStr), &proxy) != nil || validateModuleProxy(proxy) != "" {
					return fail("Некорректный набор модулей в копии")
				}
			}
			if t.table == "project_attempts" && !validateProjectAttemptRow(row) {
				return fail("Некорректная попытка проекта в копии")
			}
			if t.table == "exam_sessions" && !validateExamSessionRow(row) {
				return fail("Некорректная экзаменационная сессия в копии")
			}
			if t.table == "go_projects" {
				filesStr, _ := row["files"].(string)
				title, _ := row["title"].(string)
				var files []map[string]any
				if json.Unmarshal([]byte(filesStr), &files) != nil || !validUUID(id) || len(filesStr) > 650000 || validateGoProject(title, files) != "" || !isSafeInt(numVal(row, "version")) || numVal(row, "version") < 1 || !validTimestamp(row["created"]) || !validTimestamp(row["updated"]) {
					return fail("Некорректный проект Go в копии")
				}
			}
			if t.table == "diagnostic_attempts" {
				snapshot, _ := row["snapshot"].(string)
				module, _ := row["module"].(string)
				var snap map[string]any
				if json.Unmarshal([]byte(snapshot), &snap) != nil || !regexp.MustCompile(`^[a-zA-Z0-9_-]{1,64}$`).MatchString(id) || !regexp.MustCompile(`^[\w-]{1,100}$`).MatchString(module) || len(snapshot) > 200000 || !validDiagnosticSnapshot(snap) || !validTimestamp(row["created"]) {
					return fail("Некорректная самопроверка в копии")
				}
			}
			if t.table == "daily_plans" {
				itemsStr, _ := row["items"].(string)
				var items []any
				if json.Unmarshal([]byte(itemsStr), &items) != nil || len(itemsStr) > 200000 || validatePlanRow(row, items, ct) != "" || !isSafeInt(numVal(row, "version")) || numVal(row, "version") < 1 || !validTimestamp(row["updated"]) {
					return fail("Некорректный план в копии")
				}
			}
			if t.table == "design_solutions" {
				diagramStr, _ := row["diagram"].(string)
				title, _ := row["title"].(string)
				var dg map[string]any
				if json.Unmarshal([]byte(diagramStr), &dg) != nil || !regexp.MustCompile(`^[a-zA-Z0-9_-]{1,64}$`).MatchString(id) || len(diagramStr) > 200000 || validateDesign(title, dg) != "" || !isSafeInt(numVal(row, "version")) || numVal(row, "version") < 1 || !validTimestamp(row["updated"]) {
					return fail("Некорректная схема в копии")
				}
			}
			if t.table == "exercise_attempts" {
				ex, _ := row["exercise"].(string)
				code, _ := row["code"].(string)
				mode, _ := row["mode"].(string)
				status, _ := row["status"].(string)
				output, _ := row["output"].(string)
				if !exerciseKnown(ex) || len(code) > 100000 || (mode != "open" && mode != "full") || len(status) > 50 || len(output) > 100000 || !validTimestamp(row["created"]) {
					return fail("Некорректная попытка")
				}
			}
			if t.table == "settings" {
				val, _ := row["value"].(string)
				if (id != "theme" && id != "dailyMinutes") || len(val) > 50 || (id == "theme" && val != "dark" && val != "light") {
					return fail("Некорректная настройка")
				}
			}
		}
	}
	if len(tables["lesson_quiz_attempts"]) > maxQuizAttempts {
		return fail("История мини-тестов превышает лимит")
	}
	quizBytes := 0.0
	for _, r := range tables["lesson_quiz_attempts"] {
		quizBytes += numVal(r, "bytes")
	}
	if quizBytes > maxQuizBytes {
		return fail("История мини-тестов превышает лимит")
	}
	passed := map[string]bool{}
	for _, r := range tables["progress"] {
		if numVal(r, "quiz_passed") == 1 {
			passed[asString(r["lesson"])] = true
		}
	}
	for _, r := range tables["lesson_quiz_passes"] {
		if !passed[asString(r["lesson"])] {
			return fail("Несогласованная отметка мини-теста")
		}
	}
	if len(tables["flashcards"]) > maxFlashcards || len(tables["flashcard_events"]) > maxFlashcardEvents {
		return fail("Слишком много карточек или записей истории в копии")
	}
	if len(tables["design_case_drafts"]) > maxCaseDrafts || len(tables["design_case_attempts"]) > maxCaseAttempts {
		return fail("Слишком много кейсов System Design в копии")
	}
	if len(tables["practice_completions"]) > maxPracticeComps {
		return fail("Слишком много отметок практики в копии")
	}
	if len(tables["sql_assignment_drafts"]) > 1000 {
		return fail("Слишком много SQL-черновиков в копии")
	}
	if len(tables["sql_attempts"]) > maxSQLAttempts {
		return fail("Слишком много SQL-попыток в копии")
	}
	if len(tables["project_attempts"]) > maxProjectAttempts {
		return fail("Слишком много попыток проектов в копии")
	}
	attemptIDs := map[string]bool{}
	for _, r := range tables["project_attempts"] {
		attemptIDs[asString(r["id"])] = true
	}
	proxyBytes := 0
	for _, r := range tables["project_attempt_modules"] {
		proxyBytes += len(asString(r["proxy"]))
		if !attemptIDs[asString(r["attempt_id"])] || proxyBytes > maxProxyHistory {
			return fail("Несогласованные или слишком большие зависимости попыток в копии")
		}
	}
	projectIDs := map[string]bool{}
	for _, r := range tables["go_projects"] {
		projectIDs[asString(r["id"])] = true
	}
	projectProxyBytes := 0
	for _, r := range tables["go_project_modules"] {
		projectProxyBytes += len(asString(r["proxy"]))
		if !projectIDs[asString(r["project_id"])] || projectProxyBytes > maxProjectProxy {
			return fail("Несогласованные или слишком большие зависимости проектов в копии")
		}
	}
	if len(tables["go_projects"]) > maxGoProjects {
		return fail("Слишком много проектов Go в копии")
	}
	reviewVersions := map[string]float64{}
	for _, r := range tables["reviews"] {
		reviewVersions[asString(r["lesson"])] = numVal(r, "revision")
	}
	eventKeys := map[string]bool{}
	for _, r := range tables["review_events"] {
		lesson := asString(r["lesson"])
		rev := numVal(r, "revision")
		key := fmt.Sprintf("%s:%v", lesson, rev)
		if rv, ok := reviewVersions[lesson]; !ok || rev > rv || eventKeys[key] {
			return fail("Несогласованная история повторений")
		}
		eventKeys[key] = true
	}
	return tables, nil
}

func validatePlanRow(row map[string]any, items []any, ct *content) string {
	date, _ := row["date"].(string)
	minutes := numVal(row, "minutes")
	if !validDate(date) {
		return "Некорректная дата плана"
	}
	if minutes != float64(int64(minutes)) || minutes < 5 || minutes > 240 {
		return "Укажите от 5 до 240 минут"
	}
	if len(items) > 50 {
		return "В плане может быть не более 50 пунктов"
	}
	seen := map[string]bool{}
	sum := 0.0
	kinds := map[string]bool{"review": true, "practice": true, "lesson": true, "quiz": true}
	for _, itemRaw := range items {
		item, ok := itemRaw.(map[string]any)
		if !ok {
			return "Некорректный пункт плана"
		}
		kind, _ := item["kind"].(string)
		lessonID, _ := item["lesson"].(string)
		id, _ := item["id"].(string)
		im := numVal(item, "minutes")
		_, okDone := item["done"].(bool)
		if !kinds[kind] || id != kind+"-"+lessonID || seen[id] || im != float64(int64(im)) || im < 1 || im > 240 || !okDone {
			return "Некорректный пункт плана"
		}
		lesson := ct.lessonByID[lessonID]
		if lesson == nil || (kind == "practice" && !ct.lessonHasPractice(lesson)) {
			return "Урок или практика в плане не найдены"
		}
		seen[id] = true
		sum += im
	}
	if sum > minutes {
		return "Суммарное время пунктов превышает время плана"
	}
	return ""
}

func importBackup(db *sql.DB, backup map[string]any, ct *content) error {
	tables, err := validateBackup(backup, ct)
	if err != nil {
		return err
	}
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, t := range backupSchema {
		if _, err := tx.Exec(fmt.Sprintf("DELETE FROM %s", t.table)); err != nil {
			return err
		}
		placeholders := strings.Repeat("?,", len(t.cols))
		placeholders = placeholders[:len(placeholders)-1]
		stmt, err := tx.Prepare(fmt.Sprintf("INSERT INTO %s (%s) VALUES (%s)", t.table, strings.Join(t.cols, ","), placeholders))
		if err != nil {
			return err
		}
		for _, row := range tables[t.table] {
			args := make([]any, len(t.cols))
			for i, c := range t.cols {
				v := row[c]
				if f, ok := v.(float64); ok && isSafeInt(f) {
					// Keep integer columns numeric; floats only for REAL-typed values which this schema has none of.
					args[i] = int64(f)
				} else {
					args[i] = v
				}
			}
			if _, err := stmt.Exec(args...); err != nil {
				stmt.Close()
				return err
			}
		}
		stmt.Close()
	}
	res, err := tx.Exec(`UPDATE academy_generation SET value=? WHERE id=1`, newUUID())
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n != 1 {
		return fmt.Errorf("Не удалось обновить поколение данных")
	}
	return tx.Commit()
}
