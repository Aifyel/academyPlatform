package main

import (
	"encoding/json"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var (
	flashcardRe      = regexp.MustCompile(`^/api/flashcards/([0-9a-f-]{36})(/(review))?$`)
	flashcardEventRe = regexp.MustCompile(`^/api/flashcard-events/([0-9a-f-]{36})$`)
	caseAttemptRe    = regexp.MustCompile(`^/api/design-case-attempts/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$`)
	caseActionRe     = regexp.MustCompile(`^/api/design-cases/([a-z0-9-]{1,80})/(draft|submit)$`)
	sqlAttemptRe     = regexp.MustCompile(`^/api/sql-attempts/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$`)
	sqlDraftRe       = regexp.MustCompile(`^/api/sql-assignments/([a-z0-9-]{1,80})/draft$`)
	sqlCheckRe       = regexp.MustCompile(`^/api/sql-assignments/([a-z0-9-]{1,80})/check$`)
	examSessionRe    = regexp.MustCompile(`^/api/exam-sessions/([a-zA-Z0-9_-]{1,64})$`)
	examRe           = regexp.MustCompile(`^/api/exams/([a-z0-9-]+)(/submit)?$`)
	diagAttemptRe    = regexp.MustCompile(`^/api/diagnostic/attempts/([a-zA-Z0-9_-]{1,64})$`)
	designRe         = regexp.MustCompile(`^/api/designs/([a-zA-Z0-9_-]+)$`)
	quizAttemptsRe   = regexp.MustCompile(`^/api/lessons/([\w-]+)/quiz-attempts(?:/([0-9a-f-]+))?$`)
	quizRe           = regexp.MustCompile(`^/api/lessons/([\w-]+)/quiz$`)
	completeRe       = regexp.MustCompile(`^/api/lessons/([\w-]+)/complete$`)
	draftRe          = regexp.MustCompile(`^/api/drafts/([\w-]+)$`)
	noteRe           = regexp.MustCompile(`^/api/notes/([\w-]+)$`)
	bookmarkRe       = regexp.MustCompile(`^/api/bookmarks/([\w-]+)$`)
	reviewEventDelRe = regexp.MustCompile(`^/api/review-events/(\d+)$`)
	reviewRe         = regexp.MustCompile(`^/api/reviews/([\w-]+)$`)
	settingsRe       = regexp.MustCompile(`^/api/settings/([\w-]+)$`)
	planRe           = regexp.MustCompile(`^/api/daily-plans/(.+)$`)
)

func isSafeIntAny(v any) bool {
	f, ok := v.(float64)
	return ok && isSafeInt(f) && f == float64(int64(f))
}

func (a *app) handleFlashcards(w http.ResponseWriter, r *http.Request, p string, body map[string]any) bool {
	m := r.Method
	if m == "GET" && p == "/api/flashcards" {
		rows, _ := queryAll(a.db, `SELECT * FROM flashcards ORDER BY due,id`)
		writeJSON(w, 200, rows)
		return true
	}
	if m == "POST" && p == "/api/flashcards" {
		lesson := body["lesson"]
		lessonOK := lesson == nil
		if lstr, ok := lesson.(string); ok {
			lessonOK = a.ct.lessonByID[lstr] != nil
		}
		if !validFlashcardFields(body["front"], body["back"], lesson) || !lessonOK {
			writeJSON(w, 400, map[string]any{"error": "Заполните вопрос и ответ и выберите доступную главу."})
			return true
		}
		id := newUUID()
		stamp := nowISO()
		n := execChanges(a.db, `INSERT INTO flashcards(id,front,back,lesson,due,interval_index,version,created,updated) SELECT ?,?,?,?,?, -1,1,?,? WHERE (SELECT count(*) FROM flashcards)<?`,
			id, body["front"], body["back"], lesson, stamp, stamp, stamp, maxFlashcards)
		if n == 0 {
			writeJSON(w, 409, map[string]any{"error": "Достигнут предел карточек."})
			return true
		}
		row, _ := queryOne(a.db, `SELECT * FROM flashcards WHERE id=?`, id)
		writeJSON(w, 201, row)
		return true
	}
	if m == "GET" && p == "/api/flashcard-events" {
		q := r.URL.Query()
		beforeList := q["before"]
		beforeIDList := q["beforeId"]
		hasBefore := len(beforeList) > 0
		hasID := len(beforeIDList) > 0
		if hasBefore != hasID {
			writeJSON(w, 400, map[string]any{"error": "Некорректный указатель истории."})
			return true
		}
		var rows []map[string]any
		if hasBefore {
			before := beforeList[0]
			beforeID := beforeIDList[0]
			if _, ok := parseISO(before); !ok || len(before) > 40 || !validUUID(beforeID) {
				writeJSON(w, 400, map[string]any{"error": "Некорректный указатель истории."})
				return true
			}
			rows, _ = queryAll(a.db, `SELECT * FROM flashcard_events WHERE created<? OR (created=? AND id<?) ORDER BY created DESC,id DESC LIMIT 100`, before, before, beforeID)
		} else {
			rows, _ = queryAll(a.db, `SELECT * FROM flashcard_events ORDER BY created DESC,id DESC LIMIT 100`)
		}
		writeJSON(w, 200, rows)
		return true
	}
	if mm := flashcardEventRe.FindStringSubmatch(p); mm != nil && m == "DELETE" {
		if !validUUID(mm[1]) || body["confirmed"] != true {
			writeJSON(w, 400, map[string]any{"error": "Подтвердите удаление записи истории."})
			return true
		}
		n := execChanges(a.db, `DELETE FROM flashcard_events WHERE id=?`, mm[1])
		if n == 0 {
			writeJSON(w, 404, map[string]any{"error": "Запись не найдена."})
			return true
		}
		writeJSON(w, 200, map[string]any{"ok": true})
		return true
	}
	if mm := flashcardRe.FindStringSubmatch(p); mm != nil {
		id := mm[1]
		review := mm[3] == "review"
		if !validUUID(id) {
			writeJSON(w, 400, map[string]any{"error": "Некорректный идентификатор карточки."})
			return true
		}
		if m == "GET" && !review {
			row, _ := queryOne(a.db, `SELECT * FROM flashcards WHERE id=?`, id)
			if row == nil {
				writeJSON(w, 404, map[string]any{"error": "Карточка не найдена."})
				return true
			}
			writeJSON(w, 200, row)
			return true
		}
		if m == "PUT" && !review {
			lesson := body["lesson"]
			lessonOK := lesson == nil
			if lstr, ok := lesson.(string); ok {
				lessonOK = a.ct.lessonByID[lstr] != nil
			}
			ver := numVal(body, "version")
			if !validFlashcardFields(body["front"], body["back"], lesson) || !lessonOK || !isSafeInt(ver) || ver < 1 || ver >= 9007199254740991 {
				writeJSON(w, 400, map[string]any{"error": "Некорректные данные карточки."})
				return true
			}
			n := execChanges(a.db, `UPDATE flashcards SET front=?,back=?,lesson=?,version=version+1,updated=? WHERE id=? AND version=?`,
				body["front"], body["back"], lesson, nowISO(), id, int64(ver))
			if n == 0 {
				writeJSON(w, 409, map[string]any{"error": "Карточка изменена или удалена в другом окне. Скопируйте изменения перед обновлением."})
				return true
			}
			row, _ := queryOne(a.db, `SELECT * FROM flashcards WHERE id=?`, id)
			writeJSON(w, 200, row)
			return true
		}
		if m == "DELETE" && !review {
			ver := numVal(body, "version")
			if body["confirmed"] != true || !isSafeInt(ver) || ver < 1 {
				writeJSON(w, 400, map[string]any{"error": "Подтвердите удаление карточки."})
				return true
			}
			n := execChanges(a.db, `DELETE FROM flashcards WHERE id=? AND version=?`, id, int64(ver))
			if n == 0 {
				writeJSON(w, 409, map[string]any{"error": "Карточка изменена или удалена в другом окне."})
				return true
			}
			writeJSON(w, 200, map[string]any{"ok": true})
			return true
		}
		if m == "POST" && review {
			ver := numVal(body, "version")
			action, _ := body["action"].(string)
			switch action {
			case "remembered", "forgot", "postpone1", "postpone7", "reset":
			default:
				writeJSON(w, 400, map[string]any{"error": "Некорректное действие повторения."})
				return true
			}
			if !isSafeInt(ver) || ver < 1 || ver >= 9007199254740991 {
				writeJSON(w, 400, map[string]any{"error": "Некорректное действие повторения."})
				return true
			}
			row, _ := queryOne(a.db, `SELECT * FROM flashcards WHERE id=?`, id)
			if row == nil || asInt64(row["version"]) != int64(ver) || !validFlashcardRow(row) {
				writeJSON(w, 409, map[string]any{"error": "Карточка изменена или удалена. Обновите список перед повтором."})
				return true
			}
			stamp := nowISO()
			cur, _ := time.Parse(time.RFC3339Nano, stamp)
			due, idx, okSched := scheduleFlashcard(row, action, cur)
			if !okSched {
				writeJSON(w, 409, map[string]any{"error": "Повторение ещё не наступило или дата недопустима."})
				return true
			}
			var count int64
			_ = a.db.QueryRow(`SELECT count(*) FROM flashcard_events`).Scan(&count)
			if count >= maxFlashcardEvents {
				writeJSON(w, 409, map[string]any{"error": "История карточек заполнена. Удалите ненужные записи."})
				return true
			}
			newVer := int64(ver) + 1
			_, _ = mustExec(a.db, `UPDATE flashcards SET due=?,interval_index=?,version=?,updated=? WHERE id=?`, due, idx, newVer, stamp, id)
			_, _ = mustExec(a.db, `INSERT INTO flashcard_events(id,card_id,front,action,due_before,due_after,interval_before,interval_after,card_version,created) VALUES(?,?,?,?,?,?,?,?,?,?)`,
				newUUID(), id, row["front"], action, row["due"], scheduledIntervalBefore(row), due, idx, newVer, stamp)
			updated, _ := queryOne(a.db, `SELECT * FROM flashcards WHERE id=?`, id)
			writeJSON(w, 200, updated)
			return true
		}
		return true
	}
	return false
}

func scheduledIntervalBefore(row map[string]any) int64 { return asInt64(row["interval_index"]) }

func (a *app) handleDesignCases(w http.ResponseWriter, r *http.Request, p string, body map[string]any) bool {
	m := r.Method
	if m == "GET" && p == "/api/design-cases" {
		writeJSON(w, 200, a.ct.designCases)
		return true
	}
	if m == "GET" && p == "/api/design-case-drafts" {
		rows, _ := queryAll(a.db, `SELECT * FROM design_case_drafts ORDER BY updated DESC,case_id`)
		out := []map[string]any{}
		for _, row := range rows {
			if !validCaseDraftRow(row) {
				writeJSON(w, 500, map[string]any{"error": "Некорректный черновик кейса в хранилище."})
				return true
			}
			var cs map[string]any
			_ = json.Unmarshal([]byte(asString(row["case_snapshot"])), &cs)
			out = append(out, map[string]any{"caseId": row["case_id"], "case": cs, "version": asInt64(row["version"]), "updated": row["updated"]})
		}
		writeJSON(w, 200, out)
		return true
	}
	if m == "GET" && p == "/api/design-case-attempts" {
		rows, _ := queryAll(a.db, `SELECT * FROM design_case_attempts ORDER BY created DESC,id DESC`)
		out := []map[string]any{}
		for _, row := range rows {
			if !validCaseAttemptRow(row) {
				writeJSON(w, 500, map[string]any{"error": "Некорректная попытка кейса в хранилище."})
				return true
			}
			var cs map[string]any
			_ = json.Unmarshal([]byte(asString(row["case_snapshot"])), &cs)
			out = append(out, map[string]any{"id": row["id"], "caseId": row["case_id"], "title": cs["title"], "created": row["created"]})
		}
		writeJSON(w, 200, out)
		return true
	}
	if mm := caseAttemptRe.FindStringSubmatch(p); mm != nil {
		row, _ := queryOne(a.db, `SELECT * FROM design_case_attempts WHERE id=?`, mm[1])
		if row == nil {
			writeJSON(w, 404, map[string]any{"error": "Попытка не найдена."})
			return true
		}
		if m == "GET" {
			if !validCaseAttemptRow(row) {
				writeJSON(w, 500, map[string]any{"error": "Некорректная попытка в хранилище."})
				return true
			}
			var cs, content, diagram any
			_ = json.Unmarshal([]byte(asString(row["case_snapshot"])), &cs)
			_ = json.Unmarshal([]byte(asString(row["content"])), &content)
			_ = json.Unmarshal([]byte(asString(row["diagram"])), &diagram)
			writeJSON(w, 200, map[string]any{"id": row["id"], "case": cs, "content": content, "designTitle": row["design_title"], "diagram": diagram, "draftVersion": asInt64(row["draft_version"]), "created": row["created"]})
			return true
		}
		if m == "DELETE" {
			if body["confirmed"] != true {
				writeJSON(w, 400, map[string]any{"error": "Подтвердите удаление попытки."})
				return true
			}
			_ = execChanges(a.db, `DELETE FROM design_case_attempts WHERE id=?`, row["id"])
			writeJSON(w, 200, map[string]any{"ok": true})
			return true
		}
		return true
	}
	if mm := caseActionRe.FindStringSubmatch(p); mm != nil {
		caseID, action := mm[1], mm[2]
		if action == "draft" {
			stored, _ := queryOne(a.db, `SELECT * FROM design_case_drafts WHERE case_id=?`, caseID)
			current := a.ct.designCaseByID[caseID]
			if stored != nil && !validCaseDraftRow(stored) {
				writeJSON(w, 500, map[string]any{"error": "Некорректный черновик в хранилище."})
				return true
			}
			var task map[string]any
			if stored != nil {
				_ = json.Unmarshal([]byte(asString(stored["case_snapshot"])), &task)
			} else {
				task = current
			}
			if task == nil {
				writeJSON(w, 404, map[string]any{"error": "Кейс не найден."})
				return true
			}
			if m == "GET" {
				var content map[string]any
				ver := int64(0)
				if stored != nil {
					_ = json.Unmarshal([]byte(asString(stored["content"])), &content)
					ver = asInt64(stored["version"])
				} else {
					content = emptyCaseContent(task)
				}
				changed := current == nil || marshalJSON(current) != marshalJSON(task)
				writeJSON(w, 200, map[string]any{"case": task, "content": content, "version": ver, "catalogChanged": changed})
				return true
			}
			if m == "PUT" {
				ver := numVal(body, "version")
				content, _ := body["content"].(map[string]any)
				if !isSafeInt(ver) || ver < 0 || ver >= 9007199254740991 || !validCaseContent(task, content, false) {
					writeJSON(w, 400, map[string]any{"error": "Некорректный черновик кейса."})
					return true
				}
				updated := nowISO()
				contentRaw := marshalJSON(content)
				var n int64
				if int64(ver) == 0 {
					n = execChanges(a.db, `INSERT OR IGNORE INTO design_case_drafts(case_id,case_snapshot,content,version,updated) SELECT ?,?,?,1,? WHERE (SELECT count(*) FROM design_case_drafts)<?`,
						caseID, marshalJSON(task), contentRaw, updated, maxCaseDrafts)
				} else {
					n = execChanges(a.db, `UPDATE design_case_drafts SET content=?,version=version+1,updated=? WHERE case_id=? AND version=?`,
						contentRaw, updated, caseID, int64(ver))
				}
				if n == 0 {
					writeJSON(w, 409, map[string]any{"error": "Черновик изменён в другой вкладке или достигнут предел. Скопируйте изменения перед обновлением."})
					return true
				}
				writeJSON(w, 200, map[string]any{"version": int64(ver) + 1})
				return true
			}
			if m == "DELETE" {
				ver := numVal(body, "version")
				if body["confirmed"] != true || !isSafeInt(ver) || ver < 1 {
					writeJSON(w, 400, map[string]any{"error": "Подтвердите удаление черновика."})
					return true
				}
				n := execChanges(a.db, `DELETE FROM design_case_drafts WHERE case_id=? AND version=?`, caseID, int64(ver))
				if n == 0 {
					writeJSON(w, 409, map[string]any{"error": "Черновик изменён или удалён в другой вкладке."})
					return true
				}
				writeJSON(w, 200, map[string]any{"ok": true})
				return true
			}
			return true
		}
		if action == "submit" && m == "POST" {
			reqID, _ := body["requestId"].(string)
			ver := numVal(body, "version")
			if !validUUID(reqID) || !isSafeInt(ver) || ver < 1 || body["confirmed"] != true {
				writeJSON(w, 400, map[string]any{"error": "Сохраните черновик и подтвердите создание снимка."})
				return true
			}
			previous, _ := queryOne(a.db, `SELECT * FROM design_case_attempts WHERE id=?`, reqID)
			if previous != nil {
				if !validCaseAttemptRow(previous) || previous["case_id"] != caseID || asInt64(previous["draft_version"]) != int64(ver) {
					writeJSON(w, 409, map[string]any{"error": "Идентификатор отправки уже используется."})
					return true
				}
				writeJSON(w, 200, map[string]any{"id": previous["id"], "replayed": true})
				return true
			}
			draft, _ := queryOne(a.db, `SELECT * FROM design_case_drafts WHERE case_id=?`, caseID)
			if draft == nil || !validCaseDraftRow(draft) || asInt64(draft["version"]) != int64(ver) {
				writeJSON(w, 409, map[string]any{"error": "Черновик изменён или удалён. Сохраните свою копию и обновите его."})
				return true
			}
			var task, content map[string]any
			_ = json.Unmarshal([]byte(asString(draft["case_snapshot"])), &task)
			_ = json.Unmarshal([]byte(asString(draft["content"])), &content)
			if !validCaseContent(task, content, true) {
				writeJSON(w, 400, map[string]any{"error": "Выберите схему, заполните ответы и отметьте каждый критерий."})
				return true
			}
			design, _ := queryOne(a.db, `SELECT * FROM design_solutions WHERE id=?`, content["designId"])
			designVer, _ := content["designVersion"].(float64)
			if design == nil || asInt64(design["version"]) != int64(designVer) {
				writeJSON(w, 409, map[string]any{"error": "Схема удалена или изменена. Обновите список схем и заново выберите её версию."})
				return true
			}
			row := map[string]any{
				"id": reqID, "case_id": caseID, "case_snapshot": draft["case_snapshot"], "content": draft["content"],
				"design_title": design["title"], "diagram": design["diagram"], "draft_version": draft["version"], "created": nowISO(),
			}
			if !validCaseAttemptRow(row) {
				writeJSON(w, 400, map[string]any{"error": "Данные схемы или кейса некорректны либо превышают лимит."})
				return true
			}
			sqlRow := map[string]any{
				"id": row["id"], "case_id": row["case_id"], "case_snapshot": row["case_snapshot"], "content": row["content"],
				"design_title": row["design_title"], "diagram": row["diagram"], "draft_version": row["draft_version"], "created": row["created"],
			}
			n := execChanges(a.db, `INSERT INTO design_case_attempts(id,case_id,case_snapshot,content,design_title,diagram,draft_version,created) SELECT ?,?,?,?,?,?,?,? WHERE (SELECT count(*) FROM design_case_attempts)<?`,
				sqlRow["id"], sqlRow["case_id"], sqlRow["case_snapshot"], sqlRow["content"], sqlRow["design_title"], sqlRow["diagram"], sqlRow["draft_version"], sqlRow["created"], maxCaseAttempts)
			if n == 0 {
				writeJSON(w, 409, map[string]any{"error": "История кейсов заполнена. Удалите ненужные попытки."})
				return true
			}
			writeJSON(w, 201, map[string]any{"id": reqID, "replayed": false})
			return true
		}
		return true
	}
	return false
}

func (a *app) handleSQLAssignments(w http.ResponseWriter, r *http.Request, p string, body map[string]any) bool {
	m := r.Method
	if m == "GET" && p == "/api/sql-assignments" {
		writeJSON(w, 200, a.ct.publicSQLAssignments())
		return true
	}
	if m == "GET" && p == "/api/sql-attempts" {
		rows, _ := queryAll(a.db, `SELECT id,assignment_id,assignment_title,status,created FROM sql_attempts ORDER BY created DESC,rowid DESC`)
		writeJSON(w, 200, rows)
		return true
	}
	if mm := sqlAttemptRe.FindStringSubmatch(p); mm != nil {
		if m == "GET" {
			row, _ := queryOne(a.db, `SELECT * FROM sql_attempts WHERE id=?`, mm[1])
			if row == nil {
				writeJSON(w, 404, map[string]any{"error": "Попытка не найдена."})
				return true
			}
			writeJSON(w, 200, row)
			return true
		}
		if m == "DELETE" {
			if body["confirmed"] != true {
				writeJSON(w, 400, map[string]any{"error": "Подтвердите удаление попытки."})
				return true
			}
			n := execChanges(a.db, `DELETE FROM sql_attempts WHERE id=?`, mm[1])
			if n == 0 {
				writeJSON(w, 404, map[string]any{"error": "Попытка не найдена."})
				return true
			}
			writeJSON(w, 200, map[string]any{"ok": true})
			return true
		}
		return true
	}
	if mm := sqlDraftRe.FindStringSubmatch(p); mm != nil {
		task := a.ct.sqlByID[mm[1]]
		if task == nil {
			writeJSON(w, 404, map[string]any{"error": "SQL-задание не найдено."})
			return true
		}
		if m == "GET" {
			row, _ := queryOne(a.db, `SELECT query,version FROM sql_assignment_drafts WHERE assignment_id=?`, task["id"])
			if row == nil {
				writeJSON(w, 200, map[string]any{"query": task["starter"], "version": 0})
				return true
			}
			writeJSON(w, 200, map[string]any{"query": row["query"], "version": asInt64(row["version"])})
			return true
		}
		if m == "PUT" {
			q, _ := body["query"].(string)
			ver := numVal(body, "version")
			if len(q) > 10000 || !isWellFormed(q) || !isSafeInt(ver) || ver < 0 || ver >= 9007199254740991 {
				writeJSON(w, 400, map[string]any{"error": "Некорректный SQL-черновик."})
				return true
			}
			updated := nowISO()
			var n int64
			if int64(ver) == 0 {
				n = execChanges(a.db, `INSERT OR IGNORE INTO sql_assignment_drafts (assignment_id,query,version,updated) SELECT ?,?,?,? WHERE (SELECT count(*) FROM sql_assignment_drafts)<1000`, task["id"], q, int64(ver)+1, updated)
			} else {
				n = execChanges(a.db, `UPDATE sql_assignment_drafts SET query=?,version=?,updated=? WHERE assignment_id=? AND version=?`, q, int64(ver)+1, updated, task["id"], int64(ver))
			}
			if n == 0 {
				writeJSON(w, 409, map[string]any{"error": "Черновик изменён в другом окне или достигнут предел. Скопируйте изменения перед обновлением."})
				return true
			}
			writeJSON(w, 200, map[string]any{"version": int64(ver) + 1})
			return true
		}
		return true
	}
	if mm := sqlCheckRe.FindStringSubmatch(p); mm != nil && m == "POST" {
		if !requireLocalOrigin(w, r, "SQL-проверка доступна только в локальной собранной версии.", "Проверка доступна только через локальный адрес приложения.") {
			return true
		}
		task := a.ct.sqlByID[mm[1]]
		if task == nil {
			writeJSON(w, 404, map[string]any{"error": "SQL-задание не найдено."})
			return true
		}
		q, _ := body["query"].(string)
		if body["confirmed"] != true || !(len(q) <= 10000 && regexp.MustCompile(`(?i)^\s*(SELECT|WITH)\b`).MatchString(q)) {
			writeJSON(w, 400, map[string]any{"error": "Подтвердите проверку и введите SELECT или WITH длиной до 10 000 символов."})
			return true
		}
		result := a.pg.checkSQLAssignment(task, q, r.Context())
		out := map[string]any{}
		for k, v := range result {
			out[k] = v
		}
		historySaved, progressSaved := false, false
		var historyWarning string
		status, _ := result["status"].(string)
		if sqlAttemptStatuses[status] {
			attempt := map[string]any{
				"id": newUUID(), "assignment_id": task["id"], "assignment_title": task["title"],
				"query": q, "status": status, "message": truncateStr(asString(result["message"]), 1000), "created": nowISO(),
			}
			if validateSQLAttemptRow(attempt) {
				historySaved, progressSaved = a.savePracticeAttempt("sql", attempt, nil)
			}
			if !historySaved {
				historyWarning = "Результат и возможная отметка прогресса не сохранены. Проверьте хранилище или удалите ненужные попытки."
			}
		} else {
			historyWarning = "Результат проверки не сохранён в историю."
		}
		out["historySaved"] = historySaved
		out["progressSaved"] = progressSaved
		if historyWarning != "" {
			out["historyWarning"] = historyWarning
		}
		writeJSON(w, 200, out)
		return true
	}
	return false
}

func truncateStr(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return s[:max]
}

func (a *app) savePracticeAttempt(kind string, att map[string]any, moduleProxy map[string]any) (bool, bool) {
	tx, err := a.db.Begin()
	if err != nil {
		return false, false
	}
	defer tx.Rollback()
	var res interface{ RowsAffected() (int64, error) }
	if kind == "sql" {
		r, err := tx.Exec(`INSERT INTO sql_attempts (id,assignment_id,assignment_title,query,status,message,created) SELECT ?,?,?,?,?,?,? WHERE (SELECT count(*) FROM sql_attempts)<?`,
			att["id"], att["assignment_id"], att["assignment_title"], att["query"], att["status"], att["message"], att["created"], maxSQLAttempts)
		if err != nil {
			return false, false
		}
		res = r
	} else {
		r, err := tx.Exec(`INSERT INTO project_attempts (id,project_id,project_title,assignment_id,assignment_title,files,status,message,output,created) SELECT ?,?,?,?,?,?,?,?,?,? WHERE (SELECT count(*) FROM project_attempts)<?`,
			att["id"], att["project_id"], att["project_title"], att["assignment_id"], att["assignment_title"], att["files"], att["status"], att["message"], att["output"], att["created"], maxProjectAttempts)
		if err != nil {
			return false, false
		}
		res = r
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return false, false
	}
	if moduleProxy != nil {
		if kind != "project" || validateModuleProxy(moduleProxy) != "" {
			return false, false
		}
		raw := marshalJSON(moduleProxy)
		var used int64
		_ = tx.QueryRow(`SELECT COALESCE(SUM(length(CAST(proxy AS BLOB))),0) FROM project_attempt_modules`).Scan(&used)
		if used+int64(len(raw)) > maxProxyHistory {
			return false, false
		}
		if _, err := tx.Exec(`INSERT INTO project_attempt_modules(attempt_id,proxy) VALUES (?,?)`, att["id"], raw); err != nil {
			return false, false
		}
	}
	progressSaved := false
	if att["status"] == "Accepted" {
		c := completionForAttempt(kind, att)
		if c == nil {
			return false, false
		}
		var count int64
		_ = tx.QueryRow(`SELECT count(*) FROM practice_completions`).Scan(&count)
		if count < maxPracticeComps {
			_, _ = tx.Exec(`INSERT OR IGNORE INTO practice_completions(id,kind,assignment_id,assignment_title,attempt_id,completed) VALUES(?,?,?,?,?,?)`,
				c["id"], c["kind"], c["assignment_id"], c["assignment_title"], c["attempt_id"], c["completed"])
		}
		var found int
		_ = tx.QueryRow(`SELECT 1 FROM practice_completions WHERE id=?`, c["id"]).Scan(&found)
		progressSaved = found == 1
		if !progressSaved {
			return false, false
		}
	}
	if err := tx.Commit(); err != nil {
		return false, false
	}
	return true, progressSaved
}

func (a *app) handleExams(w http.ResponseWriter, r *http.Request, p string, body map[string]any) bool {
	m := r.Method
	if m == "GET" && p == "/api/exam-sessions" {
		a.expireExams(nowISO())
		rows, _ := queryAll(a.db, `SELECT * FROM exam_sessions ORDER BY updated DESC,rowid DESC LIMIT 100`)
		out := []map[string]any{}
		for _, row := range rows {
			v := examSessionView(row)
			ex := v["exam"].(map[string]any)
			var correct any
			if v["result"] != nil {
				correct = v["result"].(map[string]any)["correct"]
			}
			qs, _ := ex["questions"].([]map[string]any)
			out = append(out, map[string]any{
				"id": v["id"], "status": v["status"], "version": v["version"], "created": v["created"], "updated": v["updated"],
				"deadline": v["deadline"], "finishedReason": v["finishedReason"], "title": ex["title"], "examId": ex["id"],
				"correct": correct, "total": len(qs),
			})
		}
		writeJSON(w, 200, out)
		return true
	}
	if m == "POST" && p == "/api/exam-sessions" {
		examID, _ := body["examId"].(string)
		ex := a.ct.examByID[examID]
		if ex == nil {
			writeJSON(w, 404, map[string]any{"error": "Экзамен не найден"})
			return true
		}
		var duration *float64
		if dv, present := body["durationSeconds"]; present && dv != nil {
			f, ok := dv.(float64)
			if !ok || (f != 600 && f != 1200 && f != 1800 && f != 3600) {
				writeJSON(w, 400, map[string]any{"error": "Некорректное ограничение времени."})
				return true
			}
			duration = &f
		}
		id := newUUID()
		created := nowISO()
		var deadline any
		if duration != nil {
			ct, _ := time.Parse(time.RFC3339Nano, created)
			deadline = isoFormat(ct.Add(time.Duration(*duration) * time.Second))
		}
		answers := make([]any, len(ex.Questions))
		for i := range answers {
			answers[i] = nil
		}
		n := execChanges(a.db, `INSERT INTO exam_sessions (id,snapshot,answers,status,version,created,updated,deadline,finished_reason) SELECT ?,?,?,'active',1,?,?,?,NULL WHERE (SELECT count(*) FROM exam_sessions)<10000`,
			id, marshalJSON(examRaw(ex)), marshalJSON(answers), created, created, deadline)
		if n == 0 {
			writeJSON(w, 409, map[string]any{"error": "Достигнут предел истории. Удалите ненужные попытки."})
			return true
		}
		row, _ := queryOne(a.db, `SELECT * FROM exam_sessions WHERE id=?`, id)
		writeJSON(w, 201, examSessionView(row))
		return true
	}
	if mm := examSessionRe.FindStringSubmatch(p); mm != nil {
		a.expireExams(nowISO())
		row, _ := queryOne(a.db, `SELECT * FROM exam_sessions WHERE id=?`, mm[1])
		if row == nil {
			writeJSON(w, 404, map[string]any{"error": "Попытка не найдена"})
			return true
		}
		if m == "GET" {
			writeJSON(w, 200, examSessionView(row))
			return true
		}
		if m == "PUT" || m == "DELETE" {
			ver := numVal(body, "version")
			if !isSafeInt(ver) || ver < 1 {
				writeJSON(w, 400, map[string]any{"error": "Некорректная версия попытки"})
				return true
			}
			rowVer := asInt64(row["version"])
			if int64(ver) != rowVer {
				msg := "Попытка изменена в другом окне. Обновите её перед продолжением."
				if row["finished_reason"] == "timeout" {
					msg = "Время истекло. Несохранённые ответы не учтены; сохраните их в файл и обновите попытку."
				}
				writeJSON(w, 409, map[string]any{"error": msg})
				return true
			}
			if m == "DELETE" {
				n := execChanges(a.db, `DELETE FROM exam_sessions WHERE id=? AND version=?`, row["id"], rowVer)
				if n == 0 {
					writeJSON(w, 409, map[string]any{"error": "Попытка изменена в другом окне."})
					return true
				}
				writeJSON(w, 200, map[string]any{"ok": true})
				return true
			}
			if row["status"] != "active" {
				writeJSON(w, 409, map[string]any{"error": "Попытка уже завершена."})
				return true
			}
			if int64(ver) >= 9007199254740991 {
				writeJSON(w, 400, map[string]any{"error": "Достигнут предел версии попытки."})
				return true
			}
			var snapshot exam
			_ = json.Unmarshal([]byte(asString(row["snapshot"])), &snapshot)
			answersRaw, _ := body["answers"].([]any)
			finish, okFinish := body["finish"].(bool)
			valid := okFinish && len(answersRaw) == len(snapshot.Questions)
			if valid {
				for i, aRaw := range answersRaw {
					if aRaw == nil {
						continue
					}
					f, ok := aRaw.(float64)
					if !ok || f != float64(int(f)) || f < 0 || f >= float64(len(snapshot.Questions[i].Options)) {
						valid = false
					}
				}
			}
			if !valid {
				writeJSON(w, 400, map[string]any{"error": "Некорректные ответы"})
				return true
			}
			if finish {
				for _, aRaw := range answersRaw {
					if aRaw == nil {
						writeJSON(w, 400, map[string]any{"error": "Перед завершением ответьте на все вопросы."})
						return true
					}
				}
			}
			updated := nowISO()
			status := "active"
			var finished any
			if finish {
				status = "completed"
				finished = "submitted"
			}
			n := execChanges(a.db, `UPDATE exam_sessions SET answers=?,status=?,finished_reason=?,version=version+1,updated=? WHERE id=? AND version=? AND status='active' AND (deadline IS NULL OR deadline>?)`,
				marshalJSON(answersRaw), status, finished, updated, row["id"], rowVer, updated)
			if n == 0 {
				a.expireExams(nowISO())
				writeJSON(w, 409, map[string]any{"error": "Попытка изменилась или время истекло. Несохранённые ответы не учтены; обновите попытку."})
				return true
			}
			newRow, _ := queryOne(a.db, `SELECT * FROM exam_sessions WHERE id=?`, row["id"])
			writeJSON(w, 200, examSessionView(newRow))
			return true
		}
		return true
	}
	if m == "GET" && p == "/api/exams" {
		out := []map[string]any{}
		for _, ex := range a.ct.exams {
			out = append(out, map[string]any{"id": ex.ID, "revision": ex.Revision, "title": ex.Title, "description": ex.Description, "passPercent": ex.PassPercent, "questionCount": len(ex.Questions)})
		}
		writeJSON(w, 200, out)
		return true
	}
	if mm := examRe.FindStringSubmatch(p); mm != nil {
		ex := a.ct.examByID[mm[1]]
		if ex == nil {
			writeJSON(w, 404, map[string]any{"error": "Проверка не найдена"})
			return true
		}
		if m == "GET" && mm[2] == "" {
			writeJSON(w, 200, publicExam(ex))
			return true
		}
		if m == "POST" && mm[2] == "/submit" {
			answers, _ := body["answers"].([]any)
			qa := []map[string]any{}
			for _, aRaw := range answers {
				if am, ok := aRaw.(map[string]any); ok {
					qa = append(qa, am)
				} else {
					qa = append(qa, map[string]any{})
				}
			}
			st, errText, result := gradeExam(ex, body["revision"], qa, false)
			if st != 200 {
				writeJSON(w, st, map[string]any{"error": errText})
				return true
			}
			writeJSON(w, 200, result)
			return true
		}
		return true
	}
	return false
}

func examRaw(ex *exam) map[string]any {
	return map[string]any{"id": ex.ID, "revision": ex.Revision, "title": ex.Title, "description": ex.Description, "passPercent": ex.PassPercent, "questions": ex.Questions}
}

func (a *app) expireExams(stamp string) {
	_, _ = a.db.Exec(`UPDATE exam_sessions SET status='completed',finished_reason='timeout',updated=?,version=CASE WHEN version<9007199254740991 THEN version+1 ELSE version END WHERE status='active' AND deadline IS NOT NULL AND deadline<=?`, stamp, stamp)
}

func (a *app) handleDiagnostic(w http.ResponseWriter, r *http.Request, p string, body map[string]any) bool {
	m := r.Method
	if m == "GET" && p == "/api/diagnostic/attempts" {
		rows, _ := queryAll(a.db, `SELECT id,module,snapshot,created FROM diagnostic_attempts ORDER BY created DESC,rowid DESC LIMIT 100`)
		out := []map[string]any{}
		for _, row := range rows {
			var snap map[string]any
			_ = json.Unmarshal([]byte(asString(row["snapshot"])), &snap)
			delete(snap, "requestAnswers")
			nr := map[string]any{"id": row["id"], "module": row["module"], "created": row["created"], "snapshot": snap}
			out = append(out, nr)
		}
		writeJSON(w, 200, out)
		return true
	}
	if mm := diagAttemptRe.FindStringSubmatch(p); mm != nil && m == "DELETE" {
		n := execChanges(a.db, `DELETE FROM diagnostic_attempts WHERE id=?`, mm[1])
		if n == 0 {
			writeJSON(w, 404, map[string]any{"error": "Попытка не найдена"})
			return true
		}
		writeJSON(w, 200, map[string]any{"ok": true})
		return true
	}
	if m == "POST" && p == "/api/diagnostic" {
		requestID, hasReq := body["requestId"]
		var reqIDStr string
		if hasReq && requestID != nil {
			s, ok := requestID.(string)
			if !ok || !regexp.MustCompile(`^diag-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`).MatchString(s) {
				writeJSON(w, 400, map[string]any{"error": "Некорректный идентификатор отправки"})
				return true
			}
			reqIDStr = s
		}
		moduleID, _ := body["module"].(string)
		answersRaw, isArr := body["answers"].([]any)
		validAns := isArr && len(answersRaw) <= 100
		answers := []int{}
		if isArr {
			for _, aRaw := range answersRaw {
				f, ok := aRaw.(float64)
				if !ok || f != float64(int(f)) || f < 0 || f > 1000 {
					validAns = false
					break
				}
				answers = append(answers, int(f))
			}
		}
		if moduleID == "" || !validAns {
			writeJSON(w, 400, map[string]any{"error": "Некорректные ответы"})
			return true
		}
		resultFor := func(row map[string]any) map[string]any {
			var snap map[string]any
			_ = json.Unmarshal([]byte(asString(row["snapshot"])), &snap)
			delete(snap, "requestAnswers")
			results, _ := snap["results"].([]any)
			correct := 0
			for _, rr := range results {
				if rm, ok := rr.(map[string]any); ok && rm["correct"] == true {
					correct++
				}
			}
			out := map[string]any{"id": row["id"], "module": row["module"], "created": row["created"], "total": len(results), "correct": correct}
			for k, v := range snap {
				out[k] = v
			}
			return out
		}
		if reqIDStr != "" {
			if existing, _ := queryOne(a.db, `SELECT * FROM diagnostic_attempts WHERE id=?`, reqIDStr); existing != nil {
				var stored map[string]any
				_ = json.Unmarshal([]byte(asString(existing["snapshot"])), &stored)
				savedAns, _ := stored["requestAnswers"].([]any)
				same := existing["module"] == moduleID && len(savedAns) == len(answers)
				if same {
					for i, sv := range savedAns {
						if int(sv.(float64)) != answers[i] {
							same = false
						}
					}
				}
				if !same {
					writeJSON(w, 409, map[string]any{"error": "Идентификатор отправки уже использован для других ответов."})
					return true
				}
				writeJSON(w, 200, resultFor(existing))
				return true
			}
		}
		var module map[string]any
		for _, modRaw := range a.ct.catalogRaw["modules"].([]any) {
			if mm2, ok := modRaw.(map[string]any); ok && mm2["id"] == moduleID {
				module = mm2
			}
		}
		if module == nil {
			writeJSON(w, 400, map[string]any{"error": "Выберите модуль"})
			return true
		}
		lessonIDs, _ := module["lessons"].([]any)
		questions := []map[string]any{}
		for _, lid := range lessonIDs {
			if l := a.ct.lessonByID[asString(lid)]; l != nil {
				questions = append(questions, l)
			}
		}
		if len(answers) != len(questions) {
			writeJSON(w, 400, map[string]any{"error": "Ответьте на каждый вопрос модуля"})
			return true
		}
		for i, l := range questions {
			q, _ := l["question"].(map[string]any)
			opts, _ := q["options"].([]any)
			if answers[i] >= len(opts) {
				writeJSON(w, 400, map[string]any{"error": "Ответьте на каждый вопрос модуля"})
				return true
			}
		}
		results := []map[string]any{}
		for i, l := range questions {
			q, _ := l["question"].(map[string]any)
			ansF, _ := q["answer"].(float64)
			results = append(results, map[string]any{
				"lesson": l["id"], "title": l["title"],
				"correct":     float64(answers[i]) == ansF,
				"explanation": q["explanation"],
			})
		}
		snapshot := map[string]any{"moduleTitle": module["title"], "results": results}
		if reqIDStr != "" {
			ra := make([]any, len(answers))
			for i, v := range answers {
				ra[i] = float64(v)
			}
			snapshot["requestAnswers"] = ra
		}
		if !validDiagnosticSnapshot(snapshot) {
			writeJSON(w, 500, map[string]any{"error": "Вопросы модуля имеют неподдерживаемый формат"})
			return true
		}
		id := reqIDStr
		if id == "" {
			id = newUUID()
		}
		created := nowISO()
		n := execChanges(a.db, `INSERT OR IGNORE INTO diagnostic_attempts(id,module,snapshot,created) SELECT ?,?,?,? WHERE (SELECT count(*) FROM diagnostic_attempts)<10000`,
			id, moduleID, marshalJSON(snapshot), created)
		if n == 0 {
			if reqIDStr != "" {
				if row, _ := queryOne(a.db, `SELECT * FROM diagnostic_attempts WHERE id=?`, id); row != nil {
					writeJSON(w, 200, resultFor(row))
					return true
				}
			}
			writeJSON(w, 409, map[string]any{"error": "Достигнут предел истории самопроверок. Удалите ненужные попытки."})
			return true
		}
		writeJSON(w, 200, resultFor(map[string]any{"id": id, "module": moduleID, "snapshot": marshalJSON(snapshot), "created": created}))
		return true
	}
	return false
}

func (a *app) handleState(w http.ResponseWriter, r *http.Request) {
	progress, _ := queryAll(a.db, `SELECT progress.*,lesson_quiz_passes.revision AS quiz_revision FROM progress LEFT JOIN lesson_quiz_passes ON lesson_quiz_passes.lesson=progress.lesson`)
	for _, row := range progress {
		l := a.ct.lessonByID[asString(row["lesson"])]
		if l != nil {
			if q := a.ct.lessonQuizByID[asString(l["id"])]; q != nil {
				qr := asInt64(row["quiz_revision"])
				row["quiz_passed"] = boolToInt(qr == q.Revision && asInt64(row["quiz_passed"]) == 1)
			}
		}
	}
	drafts, _ := queryAll(a.db, `SELECT * FROM drafts`)
	notes, _ := queryAll(a.db, `SELECT * FROM notes`)
	bookmarks, _ := queryAll(a.db, `SELECT * FROM bookmarks`)
	reviews, _ := queryAll(a.db, `SELECT * FROM reviews`)
	settings, _ := queryAll(a.db, `SELECT * FROM settings`)
	completions, _ := queryAll(a.db, `SELECT * FROM practice_completions ORDER BY completed DESC,id`)
	solved, _ := queryAll(a.db, `SELECT DISTINCT exercise FROM exercise_attempts WHERE mode='full' AND status='Accepted'`)
	writeJSON(w, 200, map[string]any{
		"progress": progress, "drafts": drafts, "notes": notes, "bookmarks": bookmarks,
		"reviews": reviews, "settings": settings, "practiceCompletions": completions, "solved": solved,
	})
}

func boolToInt(b bool) int64 {
	if b {
		return 1
	}
	return 0
}

func (a *app) handleDailyPlans(w http.ResponseWriter, r *http.Request, p string, body map[string]any) bool {
	mm := planRe.FindStringSubmatch(p)
	if mm == nil {
		return false
	}
	date := mm[1]
	if r.Method == "GET" {
		if !validDate(date) {
			writeJSON(w, 400, map[string]any{"error": "Некорректная дата плана"})
			return true
		}
		row, _ := queryOne(a.db, `SELECT * FROM daily_plans WHERE date=?`, date)
		if row == nil {
			writeJSON(w, 200, map[string]any{"date": date, "version": 0, "minutes": nil, "items": nil})
			return true
		}
		var items any
		_ = json.Unmarshal([]byte(asString(row["items"])), &items)
		row["items"] = items
		row["minutes"] = asInt64(row["minutes"])
		row["version"] = asInt64(row["version"])
		writeJSON(w, 200, row)
		return true
	}
	if r.Method == "PUT" {
		items, _ := body["items"].([]any)
		rowForValidate := map[string]any{"date": date, "minutes": body["minutes"]}
		errText := validatePlanRow(rowForValidate, items, a.ct)
		ver := numVal(body, "version")
		if errText != "" || !isSafeInt(ver) || ver < 0 || ver >= 9007199254740991 {
			if errText == "" {
				errText = "Некорректная версия"
			}
			writeJSON(w, 400, map[string]any{"error": errText})
			return true
		}
		minutes := int64(numVal(body, "minutes"))
		clean := []map[string]any{}
		for _, itRaw := range items {
			it, _ := itRaw.(map[string]any)
			clean = append(clean, map[string]any{"id": it["id"], "kind": it["kind"], "lesson": it["lesson"], "minutes": asInt64(it["minutes"]), "done": it["done"]})
		}
		version := int64(ver) + 1
		updated := nowISO()
		var n int64
		if int64(ver) == 0 {
			n = execChanges(a.db, `INSERT OR IGNORE INTO daily_plans VALUES(?,?,?,?,?)`, date, minutes, marshalJSON(clean), version, updated)
		} else {
			n = execChanges(a.db, `UPDATE daily_plans SET minutes=?,items=?,version=?,updated=? WHERE date=? AND version=?`, minutes, marshalJSON(clean), version, updated, date, int64(ver))
		}
		if n > 0 {
			_, _ = mustExec(a.db, `INSERT INTO settings VALUES('dailyMinutes',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, strconv.FormatInt(minutes, 10))
		} else {
			writeJSON(w, 409, map[string]any{"error": "План изменён в другом окне. Сохраните свои изменения перед обновлением."})
			return true
		}
		writeJSON(w, 200, map[string]any{"date": date, "version": version, "updated": updated})
		return true
	}
	return true
}

func (a *app) handleDesigns(w http.ResponseWriter, r *http.Request, p string, body map[string]any) bool {
	m := r.Method
	if m == "GET" && p == "/api/designs" {
		rows, _ := queryAll(a.db, `SELECT id,title,version,updated FROM design_solutions ORDER BY updated DESC`)
		writeJSON(w, 200, rows)
		return true
	}
	if m == "POST" && p == "/api/designs" {
		dg, _ := body["diagram"].(map[string]any)
		if errText := validateDesign(body["title"], dg); errText != "" {
			writeJSON(w, 400, map[string]any{"error": errText})
			return true
		}
		id := newUUID()
		updated := nowISO()
		_, _ = mustExec(a.db, `INSERT INTO design_solutions VALUES(?,?,?,?,?)`, id, body["title"], marshalJSON(body["diagram"]), 1, updated)
		writeJSON(w, 201, map[string]any{"id": id, "version": 1, "updated": updated})
		return true
	}
	if mm := designRe.FindStringSubmatch(p); mm != nil {
		id := mm[1]
		if m == "GET" {
			row, _ := queryOne(a.db, `SELECT * FROM design_solutions WHERE id=?`, id)
			if row == nil {
				writeJSON(w, 404, map[string]any{"error": "Схема не найдена"})
				return true
			}
			var dg any
			_ = json.Unmarshal([]byte(asString(row["diagram"])), &dg)
			row["diagram"] = dg
			writeJSON(w, 200, row)
			return true
		}
		if m == "PUT" {
			dg, _ := body["diagram"].(map[string]any)
			errText := validateDesign(body["title"], dg)
			ver := numVal(body, "version")
			if errText != "" || !isSafeInt(ver) || ver < 1 || ver >= 9007199254740991 {
				if errText == "" {
					errText = "Некорректная версия"
				}
				writeJSON(w, 400, map[string]any{"error": errText})
				return true
			}
			updated := nowISO()
			n := execChanges(a.db, `UPDATE design_solutions SET title=?,diagram=?,version=version+1,updated=? WHERE id=? AND version=?`,
				body["title"], marshalJSON(body["diagram"]), updated, id, int64(ver))
			if n == 0 {
				writeJSON(w, 409, map[string]any{"error": "Схема изменена или удалена в другом окне. Сохраните копию перед обновлением."})
				return true
			}
			writeJSON(w, 200, map[string]any{"id": id, "version": int64(ver) + 1, "updated": updated})
			return true
		}
		if m == "DELETE" {
			ver := numVal(body, "version")
			if !isSafeInt(ver) || ver < 1 {
				writeJSON(w, 400, map[string]any{"error": "Некорректная версия"})
				return true
			}
			n := execChanges(a.db, `DELETE FROM design_solutions WHERE id=? AND version=?`, id, int64(ver))
			if n == 0 {
				writeJSON(w, 409, map[string]any{"error": "Схема изменена или удалена в другом окне"})
				return true
			}
			writeJSON(w, 200, map[string]any{"ok": true})
			return true
		}
		return true
	}
	return false
}

func (a *app) handleLessons(w http.ResponseWriter, r *http.Request, p string, body map[string]any) bool {
	m := r.Method
	if mm := quizAttemptsRe.FindStringSubmatch(p); mm != nil && (m == "GET" || m == "DELETE") {
		l := a.ct.lessonByID[mm[1]]
		if l == nil {
			writeJSON(w, 404, map[string]any{"error": "Урок не найден"})
			return true
		}
		if mm[2] == "" && m == "GET" {
			rows, _ := queryAll(a.db, `SELECT * FROM lesson_quiz_attempts WHERE lesson=? ORDER BY created DESC,rowid DESC LIMIT 50`, l["id"])
			out := []map[string]any{}
			for _, row := range rows {
				v := quizAttemptView(row)
				result := v["result"].(map[string]any)
				out = append(out, map[string]any{"id": v["id"], "created": v["created"], "revision": result["revision"], "correct": result["correct"], "total": result["total"], "passed": result["passed"]})
			}
			writeJSON(w, 200, out)
			return true
		}
		if !validUUID(mm[2]) {
			writeJSON(w, 400, map[string]any{"error": "Некорректный идентификатор попытки."})
			return true
		}
		row, _ := queryOne(a.db, `SELECT * FROM lesson_quiz_attempts WHERE id=? AND lesson=?`, mm[2], l["id"])
		if row == nil {
			writeJSON(w, 404, map[string]any{"error": "Попытка не найдена."})
			return true
		}
		if m == "GET" {
			writeJSON(w, 200, quizAttemptView(row))
			return true
		}
		if body["confirmed"] != true {
			writeJSON(w, 400, map[string]any{"error": "Подтвердите удаление попытки."})
			return true
		}
		_ = execChanges(a.db, `DELETE FROM lesson_quiz_attempts WHERE id=? AND lesson=?`, mm[2], l["id"])
		writeJSON(w, 200, map[string]any{"ok": true})
		return true
	}
	if mm := quizRe.FindStringSubmatch(p); mm != nil && m == "POST" {
		l := a.ct.lessonByID[mm[1]]
		if l == nil {
			writeJSON(w, 404, map[string]any{"error": "Урок не найден"})
			return true
		}
		lessonID := asString(l["id"])
		quiz := a.ct.lessonQuizByID[lessonID]
		var requestID string
		hasRequestID := false
		if rv, present := body["requestId"]; present && rv != nil {
			s, ok := rv.(string)
			if !ok || !validUUID(s) {
				writeJSON(w, 400, map[string]any{"error": "Некорректный идентификатор запроса."})
				return true
			}
			requestID = s
			hasRequestID = true
		}
		if !hasRequestID {
			requestID = newUUID()
		}
		if quiz != nil || hasRequestID {
			if old, _ := queryOne(a.db, `SELECT * FROM lesson_quiz_attempts WHERE id=?`, requestID); old != nil {
				if asString(old["lesson"]) != lessonID || !sameQuizRequest(old, body) {
					writeJSON(w, 409, map[string]any{"error": "Идентификатор запроса уже использован для другой попытки."})
					return true
				}
				result := quizAttemptView(old)["result"].(map[string]any)
				out := map[string]any{}
				for k, v := range result {
					out[k] = v
				}
				out["attemptId"] = old["id"]
				out["historySaved"] = true
				out["replayed"] = true
				writeJSON(w, 200, out)
				return true
			}
			if quiz == nil {
				writeJSON(w, 409, map[string]any{"error": "Этот мини-тест больше недоступен."})
				return true
			}
			answers, _ := body["answers"].([]any)
			qa := []map[string]any{}
			for _, aRaw := range answers {
				if am, ok := aRaw.(map[string]any); ok {
					qa = append(qa, am)
				} else {
					qa = append(qa, map[string]any{})
				}
			}
			st, errText, result := gradeLessonQuiz(quiz, body["revision"], qa)
			if st != 200 {
				writeJSON(w, st, map[string]any{"error": errText})
				return true
			}
			cleanAnswers := []map[string]any{}
			for _, am := range qa {
				cleanAnswers = append(cleanAnswers, map[string]any{"id": am["id"], "answer": am["answer"]})
			}
			snapshot := marshalJSON(map[string]any{"quiz": quiz, "answers": cleanAnswers})
			nbytes := len(snapshot)
			if nbytes > maxQuizSnapshot {
				writeJSON(w, 409, map[string]any{"error": "Снимок мини-теста превышает лимит."})
				return true
			}
			var cnt int64
			var bytSum int64
			_ = a.db.QueryRow(`SELECT count(*),coalesce(sum(bytes),0) FROM lesson_quiz_attempts`).Scan(&cnt, &bytSum)
			if cnt >= maxQuizAttempts || bytSum+int64(nbytes) > maxQuizBytes {
				writeJSON(w, 409, map[string]any{"error": "История мини-тестов заполнена. Удалите ненужные попытки перед проверкой."})
				return true
			}
			stamp := nowISO()
			tx, err := a.db.Begin()
			if err != nil {
				writeJSON(w, 500, map[string]any{"error": "Внутренняя ошибка сервера"})
				return true
			}
			if _, err := tx.Exec(`INSERT INTO lesson_quiz_attempts(id,lesson,snapshot,bytes,created) VALUES(?,?,?,?,?)`, requestID, lessonID, snapshot, nbytes, stamp); err != nil {
				tx.Rollback()
				writeJSON(w, 500, map[string]any{"error": "Внутренняя ошибка сервера"})
				return true
			}
			if result["passed"] == true {
				_, _ = tx.Exec(`INSERT INTO progress(lesson,quiz_passed,updated) VALUES(?,1,?) ON CONFLICT(lesson) DO UPDATE SET quiz_passed=1,updated=excluded.updated`, lessonID, stamp)
				_, _ = tx.Exec(`INSERT INTO lesson_quiz_passes(lesson,revision,passed_at) VALUES(?,?,?) ON CONFLICT(lesson) DO UPDATE SET revision=excluded.revision,passed_at=excluded.passed_at WHERE excluded.revision>=lesson_quiz_passes.revision`, lessonID, quiz.Revision, stamp)
			}
			if err := tx.Commit(); err != nil {
				writeJSON(w, 500, map[string]any{"error": "Внутренняя ошибка сервера"})
				return true
			}
			out := map[string]any{}
			for k, v := range result {
				out[k] = v
			}
			out["attemptId"] = requestID
			out["historySaved"] = true
			out["replayed"] = false
			writeJSON(w, 200, out)
			return true
		}
		ansF, ok := body["answer"].(float64)
		qmap, _ := l["question"].(map[string]any)
		opts, _ := qmap["options"].([]any)
		if !ok || ansF != float64(int(ansF)) || int(ansF) < 0 || int(ansF) >= len(opts) {
			writeJSON(w, 400, map[string]any{"error": "Выберите вариант"})
			return true
		}
		correct := int64(ansF) == asInt64(qmap["answer"])
		if correct {
			_, _ = mustExec(a.db, `INSERT INTO progress(lesson,quiz_passed,updated) VALUES(?,1,?) ON CONFLICT(lesson) DO UPDATE SET quiz_passed=1,updated=excluded.updated`, lessonID, nowISO())
		}
		writeJSON(w, 200, map[string]any{"correct": correct, "explanation": qmap["explanation"]})
		return true
	}
	if mm := completeRe.FindStringSubmatch(p); mm != nil && m == "POST" {
		l := a.ct.lessonByID[mm[1]]
		if l == nil {
			writeJSON(w, 404, map[string]any{"error": "Урок не найден"})
			return true
		}
		lessonID := asString(l["id"])
		tx, err := a.db.Begin()
		if err != nil {
			writeJSON(w, 500, map[string]any{"error": "Внутренняя ошибка сервера"})
			return true
		}
		defer tx.Rollback()
		if _, err := tx.Exec(`INSERT INTO progress(lesson,completed,updated) VALUES(?,1,?) ON CONFLICT(lesson) DO UPDATE SET completed=1,updated=excluded.updated`, lessonID, nowISO()); err != nil {
			writeJSON(w, 500, map[string]any{"error": "Внутренняя ошибка сервера"})
			return true
		}
		due := isoFormat(time.Now().UTC().Add(24 * time.Hour))
		if _, err := tx.Exec(`INSERT OR IGNORE INTO reviews(lesson,due) VALUES(?,?)`, lessonID, due); err != nil {
			writeJSON(w, 500, map[string]any{"error": "Внутренняя ошибка сервера"})
			return true
		}
		var dueVal string
		_ = tx.QueryRow(`SELECT due FROM reviews WHERE lesson=?`, lessonID).Scan(&dueVal)
		if err := tx.Commit(); err != nil {
			writeJSON(w, 500, map[string]any{"error": "Внутренняя ошибка сервера"})
			return true
		}
		writeJSON(w, 200, map[string]any{"ok": true, "due": dueVal})
		return true
	}
	return false
}

func quizAttemptView(row map[string]any) map[string]any {
	var snap struct {
		Quiz    *lessonQuiz      `json:"quiz"`
		Answers []map[string]any `json:"answers"`
	}
	_ = json.Unmarshal([]byte(asString(row["snapshot"])), &snap)
	_, _, result := gradeLessonQuiz(snap.Quiz, float64(snap.Quiz.Revision), snap.Answers)
	return map[string]any{
		"id": row["id"], "lesson": row["lesson"], "created": row["created"],
		"quiz": publicLessonQuiz(snap.Quiz), "answers": snap.Answers, "result": result,
	}
}

func sameQuizRequest(row map[string]any, body map[string]any) bool {
	var snap struct {
		Quiz    *lessonQuiz      `json:"quiz"`
		Answers []map[string]any `json:"answers"`
	}
	_ = json.Unmarshal([]byte(asString(row["snapshot"])), &snap)
	rev, ok := body["revision"].(float64)
	if !ok || int64(rev) != snap.Quiz.Revision {
		return false
	}
	answers, ok := body["answers"].([]any)
	if !ok || len(answers) != len(snap.Answers) {
		return false
	}
	for i, aRaw := range answers {
		am, ok := aRaw.(map[string]any)
		if !ok || am["id"] != snap.Answers[i]["id"] || am["answer"] != snap.Answers[i]["answer"] {
			return false
		}
	}
	return true
}

func (a *app) putDraft(w http.ResponseWriter, body map[string]any, exercise string) {
	code, _ := body["code"].(string)
	ver := numVal(body, "version")
	_, hasCode := body["code"]
	if !hasCode || len(code) > 100000 || !isWellFormed(code) || !isSafeInt(ver) || ver < 0 || ver >= 9007199254740991 {
		writeJSON(w, 400, map[string]any{"error": "Некорректный черновик"})
		return
	}
	var n int64
	if int64(ver) == 0 {
		n = execChanges(a.db, `INSERT OR IGNORE INTO drafts VALUES(?,?,?,?)`, exercise, code, int64(ver)+1, nowISO())
	} else {
		n = execChanges(a.db, `UPDATE drafts SET code=?,version=?,updated=? WHERE exercise=? AND version=?`, code, int64(ver)+1, nowISO(), exercise, int64(ver))
	}
	if n == 0 {
		writeJSON(w, 409, map[string]any{"error": "Черновик изменился. Скопируйте свой текст перед обновлением."})
		return
	}
	writeJSON(w, 200, map[string]any{"version": int64(ver) + 1})
}

func (a *app) handlePersonal(w http.ResponseWriter, r *http.Request, p string, body map[string]any) bool {
	m := r.Method
	if mm := draftRe.FindStringSubmatch(p); mm != nil {
		if !a.ct.exerciseIDs[mm[1]] {
			writeJSON(w, 404, map[string]any{"error": "Задание не найдено"})
			return true
		}
		if m == "GET" {
			row, _ := queryOne(a.db, `SELECT code,version FROM drafts WHERE exercise=?`, mm[1])
			if row == nil {
				writeJSON(w, 200, map[string]any{"code": nil, "version": 0})
				return true
			}
			writeJSON(w, 200, map[string]any{"code": row["code"], "version": asInt64(row["version"])})
			return true
		}
		if m == "PUT" {
			a.putDraft(w, body, mm[1])
			return true
		}
		return true
	}
	if m == "GET" && p == "/api/notes" {
		rows, _ := queryAll(a.db, `SELECT lesson,text,updated FROM notes WHERE text<>'' ORDER BY updated DESC,lesson`)
		writeJSON(w, 200, rows)
		return true
	}
	if mm := noteRe.FindStringSubmatch(p); mm != nil {
		l := a.ct.lessonByID[mm[1]]
		if l == nil {
			writeJSON(w, 404, map[string]any{"error": "Урок не найден"})
			return true
		}
		lessonID := asString(l["id"])
		if m == "GET" {
			row, _ := queryOne(a.db, `SELECT lesson,text,updated FROM notes WHERE lesson=?`, lessonID)
			if row == nil {
				writeJSON(w, 200, map[string]any{"lesson": lessonID, "text": "", "updated": nil})
				return true
			}
			writeJSON(w, 200, row)
			return true
		}
		if m == "PUT" {
			text, _ := body["text"].(string)
			_, hasText := body["text"]
			expRaw, hasExp := body["expectedUpdated"]
			expOK := hasExp && (expRaw == nil || (func() bool {
				s, ok := expRaw.(string)
				if !ok || len(s) > 40 {
					return false
				}
				_, ok2 := parseISO(s)
				return ok2
			})())
			if !hasText || len(text) > 100000 || !expOK {
				writeJSON(w, 400, map[string]any{"error": "Некорректная заметка или её версия"})
				return true
			}
			var oldMs int64
			if expRaw != nil {
				t, _ := parseISO(expRaw.(string))
				oldMs = t.UnixMilli()
			}
			ms := time.Now().UTC().UnixMilli()
			if oldMs+1 > ms {
				ms = oldMs + 1
			}
			if ms > 253402300799999 {
				writeJSON(w, 400, map[string]any{"error": "Некорректная версия заметки"})
				return true
			}
			updated := isoFormat(time.UnixMilli(ms).UTC())
			var n int64
			if expRaw == nil {
				n = execChanges(a.db, `INSERT OR IGNORE INTO notes(lesson,text,updated) VALUES(?,?,?)`, lessonID, text, updated)
			} else {
				n = execChanges(a.db, `UPDATE notes SET text=?,updated=? WHERE lesson=? AND updated=?`, text, updated, lessonID, expRaw.(string))
			}
			if n == 0 {
				writeJSON(w, 409, map[string]any{"error": "Заметка изменилась в другом окне. Скопируйте свой текст перед обновлением."})
				return true
			}
			writeJSON(w, 200, map[string]any{"updated": updated})
			return true
		}
		return true
	}
	if mm := bookmarkRe.FindStringSubmatch(p); mm != nil && (m == "POST" || m == "PUT") {
		l := a.ct.lessonByID[mm[1]]
		if l == nil {
			writeJSON(w, 404, map[string]any{"error": "Урок не найден"})
			return true
		}
		lessonID := asString(l["id"])
		if m == "PUT" {
			bm, ok := body["bookmarked"].(bool)
			if !ok {
				writeJSON(w, 400, map[string]any{"error": "Укажите состояние закладки"})
				return true
			}
			if bm {
				_, _ = mustExec(a.db, `INSERT OR IGNORE INTO bookmarks VALUES(?)`, lessonID)
			} else {
				_ = execChanges(a.db, `DELETE FROM bookmarks WHERE lesson=?`, lessonID)
			}
			writeJSON(w, 200, map[string]any{"bookmarked": bm})
			return true
		}
		var found int
		_ = a.db.QueryRow(`SELECT 1 FROM bookmarks WHERE lesson=?`, lessonID).Scan(&found)
		bookmarked := found == 0
		if found == 1 {
			_ = execChanges(a.db, `DELETE FROM bookmarks WHERE lesson=?`, lessonID)
		} else {
			_, _ = mustExec(a.db, `INSERT INTO bookmarks VALUES(?)`, lessonID)
		}
		writeJSON(w, 200, map[string]any{"bookmarked": bookmarked})
		return true
	}
	if m == "GET" && p == "/api/review-events" {
		lessons := r.URL.Query()["lesson"]
		cursors := r.URL.Query()["before"]
		valid := !(len(lessons) > 1 || (len(cursors) > 1))
		lessonFilter := ""
		var cursorID int64 = -1
		if len(lessons) == 1 {
			if a.ct.lessonByID[lessons[0]] == nil {
				valid = false
			} else {
				lessonFilter = lessons[0]
			}
		}
		if len(cursors) == 1 {
			if !regexp.MustCompile(`^[1-9]\d*$`).MatchString(cursors[0]) {
				valid = false
			} else {
				v, err := strconv.ParseInt(cursors[0], 10, 64)
				if err != nil {
					valid = false
				} else {
					cursorID = v
				}
			}
		}
		if !valid {
			writeJSON(w, 400, map[string]any{"error": "Некорректный фильтр истории"})
			return true
		}
		clauses := []string{}
		args := []any{}
		if lessonFilter != "" {
			clauses = append(clauses, "lesson=?")
			args = append(args, lessonFilter)
		}
		if cursorID >= 0 {
			clauses = append(clauses, "id<?")
			args = append(args, cursorID)
		}
		q := `SELECT * FROM review_events`
		if len(clauses) > 0 {
			q += " WHERE " + strings.Join(clauses, " AND ")
		}
		q += " ORDER BY id DESC LIMIT 50"
		rows, _ := queryAll(a.db, q, args...)
		writeJSON(w, 200, rows)
		return true
	}
	if mm := reviewEventDelRe.FindStringSubmatch(p); mm != nil && m == "DELETE" {
		id, err := strconv.ParseInt(mm[1], 10, 64)
		if err != nil || id < 1 || id > 9007199254740991 {
			writeJSON(w, 400, map[string]any{"error": "Некорректный идентификатор"})
			return true
		}
		n := execChanges(a.db, `DELETE FROM review_events WHERE id=?`, id)
		if n == 0 {
			writeJSON(w, 404, map[string]any{"error": "Запись не найдена"})
			return true
		}
		writeJSON(w, 200, map[string]any{"ok": true})
		return true
	}
	if mm := reviewRe.FindStringSubmatch(p); mm != nil && m == "POST" {
		action := ""
		if av, ok := body["action"].(string); ok {
			action = av
		} else if rb, ok := body["remembered"].(bool); ok {
			if rb {
				action = "remembered"
			} else {
				action = "forgot"
			}
		}
		expDue, _ := body["expectedDue"].(string)
		expIvF := numVal(body, "expectedInterval")
		expRevF := numVal(body, "expectedRevision")
		actionOK := action == "remembered" || action == "forgot" || action == "postpone1" || action == "postpone7" || action == "reset"
		if !actionOK || len(expDue) > 40 || expDue == "" || expIvF != float64(int64(expIvF)) || expIvF < 0 || expIvF > 6 || !isSafeInt(expRevF) || expRevF < 0 {
			writeJSON(w, 400, map[string]any{"error": "Некорректные данные повторения"})
			return true
		}
		a.handleReviewAction(w, mm[1], action, expDue, int64(expIvF), int64(expRevF))
		return true
	}
	if mm := settingsRe.FindStringSubmatch(p); mm != nil && m == "PUT" {
		key := mm[1]
		val, _ := body["value"].(string)
		_, hasVal := body["value"]
		valid := hasVal && (key == "theme" || key == "dailyMinutes") && len(val) <= 50
		if key == "theme" && val != "dark" && val != "light" {
			valid = false
		}
		if key == "dailyMinutes" {
			n, err := strconv.Atoi(val)
			if err != nil || n < 5 || n > 240 || !regexp.MustCompile(`^\d+$`).MatchString(val) {
				valid = false
			}
		}
		if !valid {
			writeJSON(w, 400, map[string]any{"error": "Некорректная настройка"})
			return true
		}
		_, _ = mustExec(a.db, `INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, key, val)
		writeJSON(w, 200, map[string]any{"ok": true})
		return true
	}
	return false
}

func (a *app) handleReviewAction(w http.ResponseWriter, lessonID, action, expDue string, expInterval, expRevision int64) {
	tx, err := a.db.Begin()
	if err != nil {
		writeJSON(w, 500, map[string]any{"error": "Внутренняя ошибка сервера"})
		return
	}
	defer tx.Rollback()
	var due, lesson string
	var idx, rev int64
	err = tx.QueryRow(`SELECT lesson,due,interval_index,revision FROM reviews WHERE lesson=?`, lessonID).Scan(&lesson, &due, &idx, &rev)
	if err != nil {
		writeJSON(w, 404, map[string]any{"error": "Повторение не найдено"})
		return
	}
	if due != expDue || idx != expInterval || rev != expRevision {
		writeJSON(w, 409, map[string]any{"error": "Повторение уже изменилось в другом окне. Проверьте расписание."})
		return
	}
	current := time.Now().UTC()
	dueTime, ok := parseISO(due)
	if !ok {
		writeJSON(w, 400, map[string]any{"error": "Некорректная дата повторения."})
		return
	}
	if (action == "remembered" || action == "forgot") && dueTime.After(current) {
		writeJSON(w, 409, map[string]any{"error": "Время этого повторения ещё не наступило."})
		return
	}
	var count int64
	_ = tx.QueryRow(`SELECT count(*) FROM review_events`).Scan(&count)
	if count >= maxBackupRows {
		writeJSON(w, 409, map[string]any{"error": "Достигнут предел истории повторений. Удалите ненужные записи истории."})
		return
	}
	var seq int64
	_ = tx.QueryRow(`SELECT seq FROM sqlite_sequence WHERE name='review_events'`).Scan(&seq)
	if seq >= 9007199254740991 {
		writeJSON(w, 409, map[string]any{"error": "Достигнут предел идентификаторов истории повторений."})
		return
	}
	intervals := []int64{1, 3, 7, 14, 30, 60, 90}
	index := idx
	var when time.Time
	switch action {
	case "remembered":
		index = idx + 1
		if index > int64(len(intervals)-1) {
			index = int64(len(intervals) - 1)
		}
		when = current.Add(time.Duration(intervals[index]) * 24 * time.Hour)
	case "forgot", "reset":
		index = 0
		when = current.Add(24 * time.Hour)
	case "postpone1":
		when = maxTime(current, dueTime).Add(24 * time.Hour)
	case "postpone7":
		when = maxTime(current, dueTime).Add(7 * 24 * time.Hour)
	}
	if when.UnixMilli() > 253402300799999 {
		writeJSON(w, 400, map[string]any{"error": "Дата повторения вне допустимого диапазона."})
		return
	}
	newDue := isoFormat(when)
	newRev := rev + 1
	created := nowISO()
	if _, err := tx.Exec(`UPDATE reviews SET due=?,interval_index=?,revision=? WHERE lesson=?`, newDue, index, newRev, lesson); err != nil {
		writeJSON(w, 500, map[string]any{"error": "Внутренняя ошибка сервера"})
		return
	}
	if _, err := tx.Exec(`INSERT INTO review_events(lesson,action,due_before,interval_before,due_after,interval_after,revision,created) VALUES(?,?,?,?,?,?,?,?)`,
		lesson, action, due, idx, newDue, index, newRev, created); err != nil {
		writeJSON(w, 500, map[string]any{"error": "Внутренняя ошибка сервера"})
		return
	}
	if err := tx.Commit(); err != nil {
		writeJSON(w, 500, map[string]any{"error": "Внутренняя ошибка сервера"})
		return
	}
	writeJSON(w, 200, map[string]any{"due": newDue, "interval_index": index, "revision": newRev})
}
