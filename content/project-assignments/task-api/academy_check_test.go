package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/http/httptest"
	"sort"
	"strings"
	"sync"
	"testing"
)

type academyTask struct {
	ID        int64  `json:"id"`
	Title     string `json:"title"`
	Completed bool   `json:"completed"`
}

func academyRequest(h http.Handler, method, path, body string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func academyJSON(t *testing.T, w *httptest.ResponseRecorder, status int, dst interface{}) {
	t.Helper()
	if w.Code != status {
		t.Fatalf("status: got %d, want %d; body: %s", w.Code, status, w.Body.String())
	}
	ct, _, err := mime.ParseMediaType(w.Header().Get("Content-Type"))
	if err != nil || ct != "application/json" {
		t.Fatalf("Content-Type: %q", w.Header().Get("Content-Type"))
	}
	dec := json.NewDecoder(bytes.NewReader(w.Body.Bytes()))
	if err := dec.Decode(dst); err != nil {
		t.Fatalf("invalid JSON: %v", err)
	}
	var extra interface{}
	if err := dec.Decode(&extra); err != io.EOF {
		t.Fatalf("trailing data after JSON response: %v", err)
	}
}

func academyCreate(t *testing.T, h http.Handler, title string) academyTask {
	t.Helper()
	body, err := json.Marshal(map[string]string{"title": title})
	if err != nil {
		t.Fatal(err)
	}
	w := academyRequest(h, http.MethodPost, "/tasks", string(body))
	var item academyTask
	academyJSON(t, w, http.StatusCreated, &item)
	if item.ID <= 0 || item.Title != strings.TrimSpace(title) || item.Completed {
		t.Fatalf("unexpected created task: %+v", item)
	}
	return item
}

func academyGet(t *testing.T, h http.Handler, id int64) academyTask {
	t.Helper()
	w := academyRequest(h, http.MethodGet, fmt.Sprintf("/tasks/%d", id), "")
	var item academyTask
	academyJSON(t, w, http.StatusOK, &item)
	if item.ID != id {
		t.Fatalf("id: got %d, want %d", item.ID, id)
	}
	return item
}

func TestAcademyEmptyAndIsolation(t *testing.T) {
	first, second := NewTaskHandler(), NewTaskHandler()
	if first == nil || second == nil {
		t.Fatal("NewTaskHandler returned nil")
	}
	var items []academyTask
	academyJSON(t, academyRequest(first, "GET", "/tasks", ""), 200, &items)
	if items == nil || len(items) != 0 {
		t.Fatalf("empty list must be []: %#v", items)
	}
	academyCreate(t, first, "первая")
	items = nil
	academyJSON(t, academyRequest(second, "GET", "/tasks", ""), 200, &items)
	if items == nil || len(items) != 0 {
		t.Fatalf("handlers share storage: %#v", items)
	}
}

func TestAcademyCreateAndRead(t *testing.T) {
	h := NewTaskHandler()
	a := academyCreate(t, h, "  Подготовить отчёт  ")
	b := academyCreate(t, h, "Проверить данные")
	if b.ID <= a.ID {
		t.Fatalf("IDs must increase: %d, %d", a.ID, b.ID)
	}
	if got := academyGet(t, h, a.ID); got != a {
		t.Fatalf("retrieved: %+v, want %+v", got, a)
	}
	var items []academyTask
	academyJSON(t, academyRequest(h, "GET", "/tasks", ""), 200, &items)
	if len(items) != 2 || items[0] != a || items[1] != b {
		t.Fatalf("unexpected order/content: %+v", items)
	}
}

func TestAcademyUpdateAndDelete(t *testing.T) {
	h := NewTaskHandler()
	a := academyCreate(t, h, "Старое название")
	path := fmt.Sprintf("/tasks/%d", a.ID)
	var updated academyTask
	academyJSON(t, academyRequest(h, "PATCH", path, `{"title":"  Новое название  ","completed":true}`), 200, &updated)
	if updated.ID != a.ID || updated.Title != "Новое название" || !updated.Completed {
		t.Fatalf("updated: %+v", updated)
	}
	var again academyTask
	academyJSON(t, academyRequest(h, "PATCH", path, `{"completed":false}`), 200, &again)
	if again.ID != a.ID || again.Title != updated.Title || again.Completed {
		t.Fatalf("partial update: %+v", again)
	}
	w := academyRequest(h, "DELETE", path, "")
	if w.Code != 204 || w.Body.Len() != 0 {
		t.Fatalf("delete: %d %q", w.Code, w.Body.String())
	}
	if w := academyRequest(h, "GET", path, ""); w.Code != 404 {
		t.Fatalf("GET deleted: %d", w.Code)
	}
	if w := academyRequest(h, "DELETE", path, ""); w.Code != 404 {
		t.Fatalf("DELETE deleted: %d", w.Code)
	}
	b := academyCreate(t, h, "После удаления")
	if b.ID <= a.ID {
		t.Fatalf("id reused: %d then %d", a.ID, b.ID)
	}
}

func TestAcademyValidationAndAtomicity(t *testing.T) {
	h := NewTaskHandler()
	valid := academyCreate(t, h, "Исходное название")
	path := fmt.Sprintf("/tasks/%d", valid.ID)
	badCreates := []string{`{}`, `{"title":null}`, `{"title":"   "}`, `{"title":1}`, `{"title":"ok","extra":1}`, `{"title":"ok"} {}`, `{"Title":"ok"}`, `{"title":"ok"}` + strings.Repeat(" ", 4096), `[]`, `{"title":"` + strings.Repeat("я", 201) + `"}`, `{"title":"` + strings.Repeat("x", 4100) + `"}`}
	for _, body := range badCreates {
		if w := academyRequest(h, "POST", "/tasks", body); w.Code != 400 {
			t.Fatalf("invalid create %q: %d", body, w.Code)
		}
	}
	badPatches := []string{`{}`, `{"completed":null}`, `{"completed":"true"}`, `{"title":"ok","completed":null}`, `{"title":" "}`, `{"title":"` + strings.Repeat("я", 201) + `"}`, `{"unknown":1}`, `{"completed":true} {}`}
	for _, body := range badPatches {
		if w := academyRequest(h, "PATCH", path, body); w.Code != 400 {
			t.Fatalf("invalid patch %q: %d", body, w.Code)
		}
		if got := academyGet(t, h, valid.ID); got != valid {
			t.Fatalf("invalid patch mutated task: %+v", got)
		}
	}
	var items []academyTask
	academyJSON(t, academyRequest(h, "GET", "/tasks", ""), 200, &items)
	if len(items) != 1 || items[0] != valid {
		t.Fatalf("invalid creates changed list: %+v", items)
	}
	long := strings.Repeat("я", 200)
	if got := academyCreate(t, h, long); got.Title != long {
		t.Fatal("200 Unicode characters must be accepted")
	}
}

func TestAcademyRoutingAndIDs(t *testing.T) {
	h := NewTaskHandler()
	a := academyCreate(t, h, "Маршруты")
	for _, path := range []string{"/other", "/tasks/", "/tasks/0", "/tasks/01", "/tasks/-1", "/tasks/abc", "/tasks/9999999999999999999999999", "/tasks/1/extra"} {
		if w := academyRequest(h, "GET", path, ""); w.Code != 404 {
			t.Fatalf("path %s: %d", path, w.Code)
		}
	}
	if w := academyRequest(h, "PUT", "/tasks", "{}"); w.Code != 405 {
		t.Fatalf("PUT collection: %d", w.Code)
	}
	if w := academyRequest(h, "POST", fmt.Sprintf("/tasks/%d", a.ID), "{}"); w.Code != 405 {
		t.Fatalf("POST item: %d", w.Code)
	}
	if w := academyRequest(h, "GET", "/tasks/999999", ""); w.Code != 404 {
		t.Fatalf("missing: %d", w.Code)
	}
}

func TestAcademyConcurrentCreation(t *testing.T) {
	h := NewTaskHandler()
	const n = 40
	type result struct {
		code  int
		item  academyTask
		err   error
		title string
	}
	results := make(chan result, n)
	var wg sync.WaitGroup
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			body := fmt.Sprintf(`{"title":"task-%d"}`, i)
			w := academyRequest(h, "POST", "/tasks", body)
			var item academyTask
			err := json.Unmarshal(w.Body.Bytes(), &item)
			results <- result{w.Code, item, err, fmt.Sprintf("task-%d", i)}
		}(i)
	}
	wg.Wait()
	close(results)
	ids := make(map[int64]academyTask)
	titles := make(map[string]bool)
	for r := range results {
		if r.code != 201 || r.err != nil || r.item.ID <= 0 || r.item.Completed {
			t.Fatalf("invalid concurrent result: %+v", r)
		}
		if _, duplicate := ids[r.item.ID]; duplicate {
			t.Fatalf("duplicate response id: %d", r.item.ID)
		}
		if titles[r.item.Title] || r.item.Title != r.title {
			t.Fatalf("invalid or duplicate title: %q", r.item.Title)
		}
		ids[r.item.ID] = r.item
		titles[r.item.Title] = true
	}
	var items []academyTask
	academyJSON(t, academyRequest(h, "GET", "/tasks", ""), 200, &items)
	if len(items) != n {
		t.Fatalf("list length: got %d, want %d", len(items), n)
	}
	gotIDs := make([]int64, 0, n)
	for _, item := range items {
		if original, ok := ids[item.ID]; !ok || original != item {
			t.Fatalf("unknown or changed item: %+v", item)
		}
		gotIDs = append(gotIDs, item.ID)
	}
	if !sort.SliceIsSorted(gotIDs, func(i, j int) bool { return gotIDs[i] < gotIDs[j] }) {
		t.Fatalf("list is not ordered: %v", gotIDs)
	}
	for i := 1; i < len(gotIDs); i++ {
		if gotIDs[i-1] == gotIDs[i] {
			t.Fatalf("duplicate id: %d", gotIDs[i])
		}
	}
}
