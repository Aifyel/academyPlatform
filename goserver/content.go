package main

import (
	"embed"
	"encoding/json"
	"fmt"
	"io/fs"
	"regexp"
	"strings"
)

//go:embed assets/dist assets/content
var assetsFS embed.FS

type content struct {
	catalogRaw map[string]any
	// catalogJSON is the pre-marshaled public catalog: immutable after
	// load, so the handler never rebuilds 85 lessons per request.
	catalogJSON        string
	lessons            []map[string]any
	lessonByID         map[string]map[string]any
	lessonQuizByID     map[string]*lessonQuiz
	exerciseIDs        map[string]bool
	exams              []*exam
	examByID           map[string]*exam
	designCases        []any
	designCaseByID     map[string]map[string]any
	sqlAssignments     []map[string]any
	sqlByID            map[string]map[string]any
	projectAssignments []map[string]any
	projectByID        map[string]map[string]any
}

func readAsset(path string) ([]byte, error) {
	return fs.ReadFile(assetsFS, path)
}

func loadContent() (*content, error) {
	c := &content{
		lessonByID:     map[string]map[string]any{},
		lessonQuizByID: map[string]*lessonQuiz{},
		exerciseIDs:    map[string]bool{},
		examByID:       map[string]*exam{},
		designCaseByID: map[string]map[string]any{},
		sqlByID:        map[string]map[string]any{},
		projectByID:    map[string]map[string]any{},
	}
	catRaw, err := readAsset("assets/content/catalog.json")
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(catRaw, &c.catalogRaw); err != nil {
		return nil, fmt.Errorf("каталог: %w", err)
	}
	lessonsRaw, _ := c.catalogRaw["lessons"].([]any)
	for _, lRaw := range lessonsRaw {
		l, ok := lRaw.(map[string]any)
		if !ok {
			continue
		}
		c.lessons = append(c.lessons, l)
		id, _ := l["id"].(string)
		if !lessonIDRe.MatchString(id) {
			return nil, fmt.Errorf("Некорректный ID главы: %s", id)
		}
		c.lessonByID[id] = l
		if qRaw, has := l["quiz"]; has && qRaw != nil {
			if msg := validateLessonQuizKeys(qRaw); msg != "" {
				return nil, fmt.Errorf("Некорректный мини-тест главы %s: %s", id, msg)
			}
			b, _ := json.Marshal(qRaw)
			var q lessonQuiz
			if err := json.Unmarshal(b, &q); err != nil {
				return nil, fmt.Errorf("мини-тест главы %s: %w", id, err)
			}
			if msg := validateLessonQuiz(&q); msg != "" {
				return nil, fmt.Errorf("Некорректный мини-тест главы %s: %s", id, msg)
			}
			c.lessonQuizByID[id] = &q
		}
		for _, e := range lessonExercises(l) {
			eid, _ := e["id"].(string)
			if !lessonIDRe.MatchString(eid) || eid == "playground" || c.exerciseIDs[eid] {
				return nil, fmt.Errorf("Некорректный или повторный ID упражнения: %s", eid)
			}
			c.exerciseIDs[eid] = true
		}
	}
	// exams
	examsRaw, err := readAsset("assets/content/exams.json")
	if err != nil {
		return nil, err
	}
	var bank struct {
		Version int     `json:"version"`
		Exams   []*exam `json:"exams"`
	}
	if err := json.Unmarshal(examsRaw, &bank); err != nil {
		return nil, err
	}
	if bank.Version < 1 {
		return nil, fmt.Errorf("Некорректный банк экзаменов")
	}
	for _, ex := range bank.Exams {
		if msg := validateExam(ex, func(id string) bool { _, ok := c.lessonByID[id]; return ok }); msg != "" {
			return nil, fmt.Errorf("Некорректный банк экзаменов: %s: %s", ex.ID, msg)
		}
		if c.examByID[ex.ID] != nil {
			return nil, fmt.Errorf("Некорректный банк экзаменов: повторный ID %s", ex.ID)
		}
		c.exams = append(c.exams, ex)
		c.examByID[ex.ID] = ex
	}
	// design cases
	dcRaw, err := readAsset("assets/content/design-cases.json")
	if err != nil {
		return nil, err
	}
	var dc struct {
		Version int   `json:"version"`
		Cases   []any `json:"cases"`
	}
	if err := json.Unmarshal(dcRaw, &dc); err != nil {
		return nil, err
	}
	if dc.Version != 1 || dc.Cases == nil {
		return nil, fmt.Errorf("Некорректный каталог System Design")
	}
	c.designCases = dc.Cases
	for _, caseRaw := range dc.Cases {
		cm, ok := caseRaw.(map[string]any)
		if !ok {
			continue
		}
		cid, _ := cm["id"].(string)
		c.designCaseByID[cid] = cm
	}
	// sql assignments
	sqlRaw, err := readAsset("assets/content/sql-assignments.json")
	if err != nil {
		return nil, err
	}
	var sqlCat struct {
		Assignments []map[string]any `json:"assignments"`
	}
	if err := json.Unmarshal(sqlRaw, &sqlCat); err != nil {
		return nil, err
	}
	c.sqlAssignments = sqlCat.Assignments
	for _, a := range sqlCat.Assignments {
		id, _ := a["id"].(string)
		c.sqlByID[id] = a
	}
	// project assignments
	paRaw, err := readAsset("assets/content/project-assignments.json")
	if err != nil {
		return nil, err
	}
	var paCat struct {
		Version     int              `json:"version"`
		Assignments []map[string]any `json:"assignments"`
	}
	if err := json.Unmarshal(paRaw, &paCat); err != nil {
		return nil, err
	}
	c.projectAssignments = paCat.Assignments
	for _, a := range paCat.Assignments {
		id, _ := a["id"].(string)
		c.projectByID[id] = a
		if _, _, err := c.loadProjectAssignment(id); err != nil {
			return nil, fmt.Errorf("проектное задание %s: %w", id, err)
		}
	}
	if raw, err := json.Marshal(c.publicCatalog()); err == nil {
		c.catalogJSON = string(raw)
	}
	return c, nil
}

func validateLessonQuizKeys(raw any) string {
	q, ok := raw.(map[string]any)
	if !ok {
		return "Некорректные параметры мини-теста"
	}
	exact := func(m map[string]any, allowed ...string) bool {
		if len(m) != len(allowed) {
			return false
		}
		for _, k := range allowed {
			if _, has := m[k]; !has {
				return false
			}
		}
		return true
	}
	if !exact(q, "version", "revision", "passPercent", "questions") {
		return "Некорректные параметры мини-теста"
	}
	questions, ok := q["questions"].([]any)
	if !ok {
		return "Некорректные параметры мини-теста"
	}
	for _, item := range questions {
		qm, ok := item.(map[string]any)
		if !ok || !exact(qm, "id", "prompt", "options", "answer", "explanation") {
			return "Некорректный вопрос мини-теста"
		}
	}
	return ""
}

func lessonExercises(l map[string]any) []map[string]any {
	raw, _ := l["exercises"].([]any)
	out := []map[string]any{}
	for _, e := range raw {
		if m, ok := e.(map[string]any); ok {
			out = append(out, m)
		}
	}
	return out
}

func (c *content) lesson(id string) map[string]any { return c.lessonByID[id] }

func (c *content) hasExercise(id string) bool { return c.exerciseIDs[id] }

func (c *content) lessonHasPractice(l map[string]any) bool {
	if len(lessonExercises(l)) > 0 {
		return true
	}
	m, _ := l["module"].(string)
	return m == "system-design" || m == "postgresql" || m == "interviews"
}

func (c *content) publicCatalog() map[string]any {
	out := map[string]any{}
	for k, v := range c.catalogRaw {
		if k != "lessons" {
			out[k] = v
		}
	}
	lessons := make([]map[string]any, 0, len(c.lessons))
	for _, l := range c.lessons {
		nl := map[string]any{}
		for k, v := range l {
			nl[k] = v
		}
		if q, ok := l["question"].(map[string]any); ok {
			nl["question"] = map[string]any{"prompt": q["prompt"], "options": q["options"]}
		}
		if id, _ := l["id"].(string); c.lessonQuizByID[id] != nil {
			nl["quiz"] = publicLessonQuiz(c.lessonQuizByID[id])
		}
		if _, has := l["exercises"]; has {
			exs := lessonExercises(l)
			pub := make([]map[string]any, 0, len(exs))
			for _, e := range exs {
				ne := map[string]any{}
				for k, v := range e {
					if k != "solution" {
						ne[k] = v
					}
				}
				pub = append(pub, ne)
			}
			nl["exercises"] = pub
		}
		lessons = append(lessons, nl)
	}
	out["lessons"] = lessons
	return out
}

type exerciseSpec struct {
	open        string
	hidden      string
	openTests   []string
	hiddenTests []string
}

func (c *content) loadExercise(id string) (*exerciseSpec, error) {
	if !lessonIDRe.MatchString(id) || id == "playground" || !c.exerciseIDs[id] {
		return nil, fmt.Errorf("Упражнение отсутствует в каталоге или имеет некорректный идентификатор")
	}
	base := "assets/content/exercises/" + id
	manifestRaw, err := readAsset(base + "/manifest.json")
	if err != nil {
		return nil, err
	}
	var m struct {
		Version     int      `json:"version"`
		ID          string   `json:"id"`
		OpenTests   []string `json:"openTests"`
		HiddenTests []string `json:"hiddenTests"`
	}
	if err := json.Unmarshal(manifestRaw, &m); err != nil {
		return nil, err
	}
	valid := func(items []string) bool {
		if len(items) == 0 || len(items) > 100 {
			return false
		}
		for _, x := range items {
			if !testNameRe.MatchString(x) {
				return false
			}
		}
		return true
	}
	if m.Version != 1 || m.ID != id || !valid(m.OpenTests) || !valid(m.HiddenTests) {
		return nil, fmt.Errorf("Некорректное описание тестов упражнения")
	}
	seen := map[string]bool{}
	for _, x := range append(append([]string{}, m.OpenTests...), m.HiddenTests...) {
		if seen[x] {
			return nil, fmt.Errorf("Некорректное описание тестов упражнения")
		}
		seen[x] = true
	}
	openBytes, err := readAsset(base + "/open_test.go")
	if err != nil {
		return nil, err
	}
	hiddenBytes, err := readAsset(base + "/hidden_test.go")
	if err != nil {
		return nil, err
	}
	if len(openBytes) > 200000 || len(hiddenBytes) > 200000 {
		return nil, fmt.Errorf("Файл упражнения слишком большой")
	}
	for _, pair := range [][2]any{{string(openBytes), m.OpenTests}, {string(hiddenBytes), m.HiddenTests}} {
		src := pair[0].(string)
		names := pair[1].([]string)
		if trim(src) == "" {
			return nil, fmt.Errorf("Тесты не найдены")
		}
		for _, name := range names {
			re := regexp.MustCompile(`\bfunc\s+` + regexp.QuoteMeta(name) + `\s*\(`)
			if !re.MatchString(src) {
				return nil, fmt.Errorf("Указанные тесты не найдены в соответствующем файле")
			}
		}
	}
	return &exerciseSpec{open: string(openBytes), hidden: string(hiddenBytes), openTests: m.OpenTests, hiddenTests: m.HiddenTests}, nil
}

func (c *content) loadProjectAssignment(id string) (string, []string, error) {
	if !lessonIDRe.MatchString(id) || c.projectByID[id] == nil {
		return "", nil, fmt.Errorf("Задание не найдено")
	}
	base := "assets/content/project-assignments/" + id
	manifestRaw, err := readAsset(base + "/manifest.json")
	if err != nil {
		return "", nil, err
	}
	var m struct {
		Version int      `json:"version"`
		ID      string   `json:"id"`
		Tests   []string `json:"tests"`
	}
	if err := json.Unmarshal(manifestRaw, &m); err != nil {
		return "", nil, err
	}
	if m.Version != 1 || m.ID != id || len(m.Tests) < 1 || len(m.Tests) > 100 {
		return "", nil, fmt.Errorf("Некорректный манифест проектного задания")
	}
	seen := map[string]bool{}
	for _, t := range m.Tests {
		if !testNameRe.MatchString(t) || seen[t] {
			return "", nil, fmt.Errorf("Некорректный манифест проектного задания")
		}
		seen[t] = true
	}
	srcBytes, err := readAsset(base + "/academy_check_test.go")
	if err != nil {
		return "", nil, err
	}
	src := string(srcBytes)
	if len(srcBytes) > 200000 || trim(src) == "" {
		return "", nil, fmt.Errorf("Тесты задания отсутствуют")
	}
	for _, name := range m.Tests {
		re := regexp.MustCompile(`\bfunc\s+` + regexp.QuoteMeta(name) + `\s*\(`)
		if !re.MatchString(src) {
			return "", nil, fmt.Errorf("Тесты задания отсутствуют")
		}
	}
	return src, m.Tests, nil
}

func (c *content) publicSQLAssignments() []map[string]any {
	out := []map[string]any{}
	for _, a := range c.sqlAssignments {
		out = append(out, map[string]any{
			"id": a["id"], "title": a["title"], "description": a["description"],
			"starter": a["starter"], "ordered": a["ordered"], "checkColumns": a["checkColumns"],
		})
	}
	return out
}

// ---- design cases ----

func validDesignCase(cm map[string]any) bool {
	if cm == nil || len(marshalJSON(cm)) > 50000 {
		return false
	}
	id, _ := cm["id"].(string)
	rev, ok := cm["revision"].(float64)
	title, _ := cm["title"].(string)
	desc, _ := cm["description"].(string)
	if !lessonIDRe.MatchString(id) || !ok || rev < 1 || trim(title) == "" || len(title) > 150 || trim(desc) == "" || len(desc) > 12000 {
		return false
	}
	for _, field := range []string{"questions", "criteria"} {
		list, ok := cm[field].([]any)
		if !ok || len(list) < 1 || len(list) > 10 {
			return false
		}
		seen := map[string]bool{}
		for _, e := range list {
			em, ok := e.(map[string]any)
			if !ok {
				return false
			}
			eid, _ := em["id"].(string)
			etext, _ := em["text"].(string)
			if !lessonIDRe.MatchString(eid) || seen[eid] || trim(etext) == "" || len(etext) > 2000 {
				return false
			}
			seen[eid] = true
		}
	}
	return true
}

func emptyCaseContent(cm map[string]any) map[string]any {
	answers := map[string]any{}
	for _, q := range cm["questions"].([]any) {
		answers[q.(map[string]any)["id"].(string)] = ""
	}
	checks := map[string]any{}
	for _, q := range cm["criteria"].([]any) {
		checks[q.(map[string]any)["id"].(string)] = nil
	}
	return map[string]any{"designId": nil, "designVersion": nil, "answers": answers, "checks": checks}
}

func validCaseContent(cm map[string]any, data map[string]any, complete bool) bool {
	if !validDesignCase(cm) || data == nil || len(data) != 4 {
		return false
	}
	for _, k := range []string{"designId", "designVersion", "answers", "checks"} {
		if _, ok := data[k]; !ok {
			return false
		}
	}
	if len(marshalJSON(data)) > 100000 {
		return false
	}
	if data["designId"] == nil {
		if data["designVersion"] != nil {
			return false
		}
	} else {
		dv, ok := data["designVersion"].(float64)
		ds, ok2 := data["designId"].(string)
		if !ok || !ok2 || !validUUID(ds) || dv < 1 || dv != float64(int64(dv)) {
			return false
		}
	}
	for _, spec := range []struct {
		field string
		list  []any
		check bool
	}{
		{"answers", cm["questions"].([]any), false},
		{"checks", cm["criteria"].([]any), true},
	} {
		values, ok := data[spec.field].(map[string]any)
		if !ok || len(values) != len(spec.list) {
			return false
		}
		for _, q := range spec.list {
			qid := q.(map[string]any)["id"].(string)
			v, present := values[qid]
			if !present {
				return false
			}
			if spec.check {
				if v != nil && v != true && v != false {
					return false
				}
				if complete && v == nil {
					return false
				}
			} else {
				s, ok := v.(string)
				if !ok || len(s) > 4000 || !isWellFormed(s) || (complete && trim(s) == "") {
					return false
				}
			}
		}
	}
	return !complete || data["designId"] != nil
}

func validCaseDraftRow(row map[string]any) bool {
	caseID, _ := row["case_id"].(string)
	snapshot := asString(row["case_snapshot"])
	content := asString(row["content"])
	if !lessonIDRe.MatchString(caseID) || trim(snapshot) == "" || len(snapshot) > 50000 || trim(content) == "" || len(content) > 100000 || asInt64(row["version"]) < 1 || !validTimestamp(row["updated"]) {
		return false
	}
	var cm, data map[string]any
	if json.Unmarshal([]byte(snapshot), &cm) != nil || json.Unmarshal([]byte(content), &data) != nil {
		return false
	}
	if cm["id"] != caseID {
		return false
	}
	return validCaseContent(cm, data, false)
}

func validCaseAttemptRow(row map[string]any) bool {
	id, _ := row["id"].(string)
	caseID, _ := row["case_id"].(string)
	snapshot := asString(row["case_snapshot"])
	content := asString(row["content"])
	title := asString(row["design_title"])
	diagram := asString(row["diagram"])
	if !validUUID(id) || !lessonIDRe.MatchString(caseID) || trim(snapshot) == "" || len(snapshot) > 50000 || trim(content) == "" || len(content) > 100000 || trim(title) == "" || len(title) > 100 || trim(diagram) == "" || len(diagram) > 200000 || asInt64(row["draft_version"]) < 1 || !validTimestamp(row["created"]) {
		return false
	}
	var cm, data, dg map[string]any
	if json.Unmarshal([]byte(snapshot), &cm) != nil || json.Unmarshal([]byte(content), &data) != nil || json.Unmarshal([]byte(diagram), &dg) != nil {
		return false
	}
	if cm["id"] != caseID || !validCaseContent(cm, data, true) {
		return false
	}
	return validateDesign(title, dg) == ""
}

var _ = strings.TrimSpace
