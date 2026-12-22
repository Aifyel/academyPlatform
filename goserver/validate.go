package main

import (
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"strings"
	"time"
)

const (
	maxFlashcards      = 1000
	maxFlashcardEvents = 10000
	maxQuizAttempts    = 1000
	maxQuizBytes       = 8 * 1024 * 1024
	maxQuizSnapshot    = 256 * 1024
	maxBackupRows      = 100000
	maxBackupBytes     = 50 * 1024 * 1024
	maxGoProjects      = 100
	maxProjectAttempts = 50
	maxSQLAttempts     = 500
	maxPracticeComps   = 10000
	maxProxyHistory    = 12 * 1024 * 1024
	maxProjectProxy    = 12 * 1024 * 1024
	maxCaseDrafts      = 1000
	maxCaseAttempts    = 100
)

var flashcardIntervals = []int{1, 3, 7, 14, 30, 60, 90}

var componentTypes = map[string]bool{
	"Client": true, "DNS": true, "CDN": true, "Load Balancer": true, "Reverse Proxy": true,
	"API Gateway": true, "Go Service": true, "PostgreSQL": true, "Database Replica": true,
	"Redis": true, "Kafka": true, "RabbitMQ": true, "Object Storage": true, "Worker": true,
	"Scheduler": true, "External API": true, "Monitoring": true, "Logging": true, "Tracing": true,
}

func validFlashcardFields(front, back, lesson any) bool {
	f, ok1 := front.(string)
	b, ok2 := back.(string)
	if !ok1 || !ok2 || !flashText(f, 2000) || !flashText(b, 4000) {
		return false
	}
	if lesson == nil {
		return true
	}
	l, ok := lesson.(string)
	return ok && regexp.MustCompile(`^[a-zA-Z0-9_-]{1,100}$`).MatchString(l)
}

func flashText(s string, max int) bool {
	return len(s) <= max && isWellFormed(s) && trim(s) != ""
}

func validFlashcardRow(row map[string]any) bool {
	id, _ := row["id"].(string)
	if !validUUID(id) || !validFlashcardFields(row["front"], row["back"], row["lesson"]) {
		return false
	}
	if !validTimestamp(row["due"]) || !validTimestamp(row["created"]) || !validTimestamp(row["updated"]) {
		return false
	}
	idx := asInt64(row["interval_index"])
	if idx < -1 || idx >= int64(len(flashcardIntervals)) {
		return false
	}
	v := asInt64(row["version"])
	return v >= 1 && v <= 9007199254740991
}

func validFlashcardEventRow(row map[string]any) bool {
	id, _ := row["id"].(string)
	cardID, _ := row["card_id"].(string)
	front, _ := row["front"].(string)
	action, _ := row["action"].(string)
	if !validUUID(id) || !validUUID(cardID) || !flashText(front, 2000) {
		return false
	}
	switch action {
	case "remembered", "forgot", "postpone1", "postpone7", "reset":
	default:
		return false
	}
	if !validTimestamp(row["due_before"]) || !validTimestamp(row["due_after"]) || !validTimestamp(row["created"]) {
		return false
	}
	cv := asInt64(row["card_version"])
	return cv >= 2
}

func scheduleFlashcard(row map[string]any, action string, current time.Time) (due string, index int64, ok bool) {
	if !validFlashcardRow(row) {
		return "", 0, false
	}
	old, okParse := parseISO(asString(row["due"]))
	if !okParse {
		return "", 0, false
	}
	index = asInt64(row["interval_index"])
	var when time.Time
	switch action {
	case "remembered":
		if old.After(current) {
			return "", 0, false
		}
		index++
		if index > int64(len(flashcardIntervals)-1) {
			index = int64(len(flashcardIntervals) - 1)
		}
		when = current.Add(time.Duration(flashcardIntervals[index]) * 24 * time.Hour)
	case "forgot":
		if old.After(current) {
			return "", 0, false
		}
		index = 0
		when = current.Add(24 * time.Hour)
	case "reset":
		index = -1
		when = current
	case "postpone1":
		when = maxTime(current, old).Add(24 * time.Hour)
	case "postpone7":
		when = maxTime(current, old).Add(7 * 24 * time.Hour)
	default:
		return "", 0, false
	}
	if when.UnixMilli() < 0 || when.UnixMilli() > 253402300799999 {
		return "", 0, false
	}
	return isoFormat(when), index, true
}

func maxTime(a, b time.Time) time.Time {
	if a.After(b) {
		return a
	}
	return b
}

// ---- lesson quiz ----

type quizQuestion struct {
	ID          string   `json:"id"`
	Prompt      string   `json:"prompt"`
	Options     []string `json:"options"`
	Answer      int      `json:"answer"`
	Explanation string   `json:"explanation"`
}

type lessonQuiz struct {
	Version     int            `json:"version"`
	Revision    int64          `json:"revision"`
	PassPercent int            `json:"passPercent"`
	Questions   []quizQuestion `json:"questions"`
}

func quizTextOK(s string, max int) bool {
	return len(s) <= max && isWellFormed(s) && trim(s) != "" && !strings.ContainsRune(s, 0)
}

func validateLessonQuiz(q *lessonQuiz) string {
	if q == nil || q.Version != 1 || q.Revision < 1 || q.PassPercent < 1 || q.PassPercent > 100 || len(q.Questions) < 1 || len(q.Questions) > 50 {
		return "Некорректные параметры мини-теста"
	}
	ids := map[string]bool{}
	for _, qu := range q.Questions {
		if !lessonIDRe.MatchString(qu.ID) || ids[qu.ID] || !quizTextOK(qu.Prompt, 2000) || len(qu.Options) < 2 || len(qu.Options) > 10 || qu.Answer < 0 || qu.Answer >= len(qu.Options) || !quizTextOK(qu.Explanation, 5000) {
			return "Некорректный вопрос мини-теста"
		}
		seen := map[string]bool{}
		for _, o := range qu.Options {
			if !quizTextOK(o, 1000) || seen[o] {
				return "Некорректный вопрос мини-теста"
			}
			seen[o] = true
		}
		ids[qu.ID] = true
	}
	raw, _ := json.Marshal(q)
	if len(raw) > 200000 {
		return "Мини-тест превышает ограничение размера"
	}
	return ""
}

func publicLessonQuiz(q *lessonQuiz) map[string]any {
	qs := make([]map[string]any, len(q.Questions))
	for i, qu := range q.Questions {
		qs[i] = map[string]any{"id": qu.ID, "prompt": qu.Prompt, "options": qu.Options}
	}
	return map[string]any{"version": q.Version, "revision": q.Revision, "passPercent": q.PassPercent, "questions": qs}
}

type quizAnswer struct {
	ID     string `json:"id"`
	Answer *int   `json:"answer"`
}

func gradeLessonQuiz(q *lessonQuiz, revision any, answers []map[string]any) (status int, errText string, result map[string]any) {
	rev, isNum := revision.(float64)
	if !isNum || int64(rev) != q.Revision {
		return 409, "Мини-тест изменился. Обновите страницу перед проверкой.", nil
	}
	if len(answers) != len(q.Questions) {
		return 400, "Ответьте на каждый вопрос в указанном порядке.", nil
	}
	vals := make([]int, len(answers))
	for i, a := range answers {
		id, _ := a["id"].(string)
		ansRaw, present := a["answer"]
		ans, isNum := ansRaw.(float64)
		if !present || id != q.Questions[i].ID || !isNum || int64(ans) != int64(int(ans)) || ans < 0 || ans >= float64(len(q.Questions[i].Options)) {
			return 400, "Ответьте на каждый вопрос в указанном порядке.", nil
		}
		vals[i] = int(ans)
	}
	results := make([]map[string]any, len(q.Questions))
	correct := 0
	for i, qu := range q.Questions {
		ok := vals[i] == qu.Answer
		if ok {
			correct++
		}
		results[i] = map[string]any{"id": qu.ID, "correct": ok, "explanation": qu.Explanation}
	}
	return 200, "", map[string]any{
		"revision": q.Revision, "correct": correct, "total": len(q.Questions),
		"passPercent": q.PassPercent, "passed": correct*100 >= q.PassPercent*len(q.Questions), "results": results,
	}
}

func validQuizAttemptRow(row map[string]any) bool {
	id, _ := row["id"].(string)
	lesson, _ := row["lesson"].(string)
	snapshot, _ := row["snapshot"].(string)
	if !validUUID(id) || !lessonIDRe.MatchString(lesson) || asInt64(row["bytes"]) != int64(len(snapshot)) || asInt64(row["bytes"]) > maxQuizSnapshot || !validTimestamp(row["created"]) {
		return false
	}
	var snap struct {
		Quiz    *lessonQuiz                `json:"quiz"`
		Answers []map[string]any           `json:"answers"`
		Extra   map[string]json.RawMessage `json:"-"`
	}
	var rawMap map[string]json.RawMessage
	if err := json.Unmarshal([]byte(snapshot), &rawMap); err != nil || len(rawMap) != 2 {
		return false
	}
	if _, ok := rawMap["quiz"]; !ok {
		return false
	}
	if _, ok := rawMap["answers"]; !ok {
		return false
	}
	if err := json.Unmarshal([]byte(snapshot), &snap); err != nil || snap.Quiz == nil {
		return false
	}
	if validateLessonQuiz(snap.Quiz) != "" {
		return false
	}
	st, _, _ := gradeLessonQuiz(snap.Quiz, float64(snap.Quiz.Revision), snap.Answers)
	return st == 200
}

// ---- exams ----

type examQuestion struct {
	ID          string   `json:"id"`
	Lesson      string   `json:"lesson"`
	Prompt      string   `json:"prompt"`
	Options     []string `json:"options"`
	Answer      int      `json:"answer"`
	Explanation string   `json:"explanation"`
}

type exam struct {
	ID          string         `json:"id"`
	Revision    int64          `json:"revision"`
	Title       string         `json:"title"`
	Description string         `json:"description"`
	PassPercent int            `json:"passPercent"`
	Questions   []examQuestion `json:"questions"`
}

func examIDOK(s string) bool { return lessonIDRe.MatchString(s) }

func validateExam(ex *exam, lessonExists func(string) bool) string {
	if ex == nil || !examIDOK(ex.ID) || ex.Revision < 1 || trim(ex.Title) == "" || trim(ex.Description) == "" || ex.PassPercent < 1 || ex.PassPercent > 100 || len(ex.Questions) < 1 || len(ex.Questions) > 100 {
		return "Некорректные параметры"
	}
	ids := map[string]bool{}
	for _, q := range ex.Questions {
		if !examIDOK(q.ID) || ids[q.ID] || !examIDOK(q.Lesson) || (lessonExists != nil && !lessonExists(q.Lesson)) || trim(q.Prompt) == "" || len(q.Options) < 2 || len(q.Options) > 10 || q.Answer < 0 || q.Answer >= len(q.Options) || trim(q.Explanation) == "" {
			return "Некорректный вопрос"
		}
		seen := map[string]bool{}
		for _, o := range q.Options {
			if trim(o) == "" || seen[o] {
				return "Некорректный вопрос"
			}
			seen[o] = true
		}
		ids[q.ID] = true
	}
	return ""
}

func publicExam(ex *exam) map[string]any {
	qs := make([]map[string]any, len(ex.Questions))
	for i, q := range ex.Questions {
		qs[i] = map[string]any{"id": q.ID, "lesson": q.Lesson, "prompt": q.Prompt, "options": q.Options}
	}
	return map[string]any{"id": ex.ID, "revision": ex.Revision, "title": ex.Title, "description": ex.Description, "passPercent": ex.PassPercent, "questions": qs}
}

func gradeExam(ex *exam, revision any, answers []map[string]any, allowUnanswered bool) (int, string, map[string]any) {
	rev, isNum := revision.(float64)
	if !isNum || int64(rev) != ex.Revision {
		return 409, "Набор вопросов изменился. Начните проверку заново.", nil
	}
	if len(answers) != len(ex.Questions) {
		return 400, "Ответьте на каждый вопрос в указанном порядке.", nil
	}
	vals := make([]*int, len(answers))
	for i, a := range answers {
		id, _ := a["id"].(string)
		if id != ex.Questions[i].ID {
			return 400, "Ответьте на каждый вопрос в указанном порядке.", nil
		}
		raw, present := a["answer"]
		if !present {
			return 400, "Ответьте на каждый вопрос в указанном порядке.", nil
		}
		if raw == nil {
			if !allowUnanswered {
				return 400, "Ответьте на каждый вопрос в указанном порядке.", nil
			}
			continue
		}
		f, isNum := raw.(float64)
		if !isNum || f != float64(int(f)) || f < 0 || f >= float64(len(ex.Questions[i].Options)) {
			return 400, "Ответьте на каждый вопрос в указанном порядке.", nil
		}
		v := int(f)
		vals[i] = &v
	}
	results := make([]map[string]any, len(ex.Questions))
	correct := 0
	for i, q := range ex.Questions {
		ok := vals[i] != nil && *vals[i] == q.Answer
		if ok {
			correct++
		}
		answered := vals[i] != nil
		results[i] = map[string]any{"id": q.ID, "lesson": q.Lesson, "correct": ok, "answered": answered, "explanation": q.Explanation}
	}
	return 200, "", map[string]any{
		"correct": correct, "total": len(ex.Questions), "passPercent": ex.PassPercent,
		"passed": correct*100 >= ex.PassPercent*len(ex.Questions), "results": results,
	}
}

func validateExamSessionRow(row map[string]any) bool {
	id, _ := row["id"].(string)
	status, _ := row["status"].(string)
	if !regexp.MustCompile(`^[a-zA-Z0-9_-]{1,64}$`).MatchString(id) || (status != "active" && status != "completed") {
		return false
	}
	if asInt64(row["version"]) < 1 || !validTimestamp(row["created"]) || !validTimestamp(row["updated"]) {
		return false
	}
	snapshot, _ := row["snapshot"].(string)
	answersRaw, _ := row["answers"].(string)
	if len(snapshot) > 200000 || len(answersRaw) > 20000 {
		return false
	}
	var ex exam
	if err := json.Unmarshal([]byte(snapshot), &ex); err != nil {
		return false
	}
	if validateExam(&ex, nil) != "" {
		return false
	}
	var answers []any
	if err := json.Unmarshal([]byte(answersRaw), &answers); err != nil || len(answers) != len(ex.Questions) {
		return false
	}
	for i, a := range answers {
		if a == nil {
			continue
		}
		f, ok := a.(float64)
		if !ok || f < 0 || f >= float64(len(ex.Questions[i].Options)) {
			return false
		}
	}
	deadline := row["deadline"]
	created, _ := parseISO(asString(row["created"]))
	updated, _ := parseISO(asString(row["updated"]))
	if deadline != nil {
		dl, ok := parseISO(asString(deadline))
		if !ok {
			return false
		}
		diff := dl.Sub(created).Milliseconds()
		if diff != 600000 && diff != 1200000 && diff != 1800000 && diff != 3600000 {
			return false
		}
	}
	finished := row["finished_reason"]
	if status == "active" && finished != nil {
		return false
	}
	if status == "completed" && finished != "submitted" && finished != "timeout" {
		return false
	}
	if finished == "timeout" {
		if deadline == nil {
			return false
		}
		dl, _ := parseISO(asString(deadline))
		if updated.Before(dl) {
			return false
		}
	}
	if finished == "submitted" && deadline != nil {
		dl, _ := parseISO(asString(deadline))
		if !updated.Before(dl) {
			return false
		}
	}
	if status == "completed" && finished != "timeout" {
		for _, a := range answers {
			if a == nil {
				return false
			}
		}
	}
	return true
}

func examSessionView(row map[string]any) map[string]any {
	var ex exam
	_ = json.Unmarshal([]byte(asString(row["snapshot"])), &ex)
	var answers []any
	_ = json.Unmarshal([]byte(asString(row["answers"])), &answers)
	status := asString(row["status"])
	var result map[string]any
	if status == "completed" {
		qa := make([]map[string]any, len(ex.Questions))
		for i := range ex.Questions {
			qa[i] = map[string]any{"id": ex.Questions[i].ID, "answer": answers[i]}
		}
		_, _, result = gradeExam(&ex, float64(ex.Revision), qa, asString(row["finished_reason"]) == "timeout")
	}
	return map[string]any{
		"id": row["id"], "status": status, "version": asInt64(row["version"]),
		"created": row["created"], "updated": row["updated"], "deadline": row["deadline"],
		"finishedReason": row["finished_reason"], "exam": publicExam(&ex), "answers": answers, "result": result,
	}
}

// ---- misc validators ----

func validDate(s string) bool {
	if !regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`).MatchString(s) {
		return false
	}
	t, err := time.Parse("2006-01-02", s)
	return err == nil && t.Format("2006-01-02") == s
}

func validDiagnosticSnapshot(v map[string]any) bool {
	title, _ := v["moduleTitle"].(string)
	if title == "" || len(title) > 200 {
		return false
	}
	results, ok := v["results"].([]any)
	if !ok || len(results) == 0 || len(results) > 100 {
		return false
	}
	seen := map[string]bool{}
	for _, rRaw := range results {
		r, ok := rRaw.(map[string]any)
		if !ok {
			return false
		}
		lesson, _ := r["lesson"].(string)
		t, _ := r["title"].(string)
		correct, ok2 := r["correct"].(bool)
		_ = correct
		expl, _ := r["explanation"].(string)
		if lesson == "" || len(lesson) > 100 || !regexp.MustCompile(`^[\w-]+$`).MatchString(lesson) || t == "" || len(t) > 200 || !ok2 || expl == "" || len(expl) > 5000 || seen[lesson] {
			return false
		}
		seen[lesson] = true
	}
	if ra, present := v["requestAnswers"]; present && ra != nil {
		arr, ok := ra.([]any)
		if !ok || len(arr) != len(results) {
			return false
		}
		for _, a := range arr {
			f, ok := a.(float64)
			if !ok || f < 0 || f > 1000 {
				return false
			}
		}
	}
	return true
}

func validateDesign(title any, diagram map[string]any) string {
	t, _ := title.(string)
	if len(t) > 100 || trim(t) == "" {
		return "Укажите название схемы"
	}
	return validateDiagram(diagram)
}

func validateDiagram(diagram map[string]any) string {
	if diagram == nil {
		return "Некорректная схема"
	}
	nodesRaw, _ := diagram["nodes"].([]any)
	edgesRaw, _ := diagram["edges"].([]any)
	if _, ok := diagram["nodes"]; !ok {
		return "Некорректная схема"
	}
	if _, ok := diagram["edges"]; !ok {
		return "Некорректная схема"
	}
	if len(nodesRaw) > 100 || len(edgesRaw) > 300 {
		return "Некорректная схема"
	}
	if modelRaw, hasModel := diagram["model"]; hasModel {
		model, ok := modelRaw.(map[string]any)
		if !ok || !calculateDesignModel(model) {
			return "Некорректные параметры нагрузки"
		}
	}
	keyRe := regexp.MustCompile(`^[a-zA-Z0-9_-]{1,64}$`)
	ids := map[string]bool{}
	for _, nRaw := range nodesRaw {
		n, ok := nRaw.(map[string]any)
		if !ok {
			return "Некорректный компонент"
		}
		id, _ := n["id"].(string)
		typ, _ := n["type"].(string)
		label, _ := n["label"].(string)
		desc, _ := n["description"].(string)
		x, okX := n["x"].(float64)
		y, okY := n["y"].(float64)
		if !keyRe.MatchString(id) || ids[id] || !componentTypes[typ] || len(label) > 80 || trim(label) == "" || len(desc) > 500 || !okX || !okY || math.IsNaN(x) || math.IsNaN(y) || x < 0 || y < 0 || x > 2000 || y > 2000 {
			return "Некорректный компонент"
		}
		ids[id] = true
	}
	seen := map[string]bool{}
	for _, eRaw := range edgesRaw {
		e, ok := eRaw.(map[string]any)
		if !ok {
			return "Некорректное соединение"
		}
		from, _ := e["from"].(string)
		to, _ := e["to"].(string)
		if !ids[from] || !ids[to] || from == to || seen[from+":"+to] {
			return "Некорректное соединение"
		}
		seen[from+":"+to] = true
	}
	return ""
}

// calculateDesignModel ports src/designMath.js calculate(): valid iff all
// numeric fields are finite non-negative numbers with sane percents/unit and
// every derived value stays finite.
func calculateDesignModel(m map[string]any) bool {
	num := func(k string) (float64, bool) {
		v, ok := m[k].(float64)
		return v, ok && !math.IsNaN(v) && !math.IsInf(v, 0)
	}
	vals := map[string]float64{}
	for _, k := range []string{"requests", "peak", "readPercent", "hitPercent", "records", "recordSize", "arrival", "processing", "duration"} {
		v, ok := num(k)
		if !ok || v < 0 {
			return false
		}
		vals[k] = v
	}
	if vals["readPercent"] > 100 || vals["hitPercent"] > 100 {
		return false
	}
	unit, _ := m["unit"].(string)
	var divisor float64
	switch unit {
	case "MB":
		divisor = 1e6
	case "MiB":
		divisor = 1024 * 1024
	case "GB":
		divisor = 1e9
	case "GiB":
		divisor = 1024 * 1024 * 1024
	default:
		return false
	}
	avg := vals["requests"] / 86400
	peak := avg * vals["peak"]
	read := peak * vals["readPercent"] / 100
	write := peak - read
	bytesVal := vals["records"] * vals["recordSize"]
	db := write + read*(1-vals["hitPercent"]/100)
	queue := vals["arrival"] - vals["processing"]
	if queue < 0 {
		queue = 0
	}
	queue *= vals["duration"]
	for _, x := range []float64{avg, peak, read, write, bytesVal, bytesVal / divisor, db, queue} {
		if math.IsNaN(x) || math.IsInf(x, 0) {
			return false
		}
	}
	return true
}

func validRunnerStdin(s string) bool { return len(s) <= 100000 && isWellFormed(s) }

func validRunnerArgs(args any) bool {
	arr, ok := args.([]any)
	if !ok || len(arr) > 100 {
		return false
	}
	for _, a := range arr {
		s, ok := a.(string)
		if !ok || len(s) > 1000 || strings.ContainsRune(s, 0) {
			return false
		}
	}
	return true
}

func marshalJSON(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

var _ = fmt.Sprintf
