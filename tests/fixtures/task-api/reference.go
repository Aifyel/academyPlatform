package main

import (
	"encoding/json"
	"io"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"unicode/utf8"
)

type task struct {
	ID        int64  `json:"id"`
	Title     string `json:"title"`
	Completed bool   `json:"completed"`
}
type store struct {
	mu   sync.Mutex
	next int64
	data map[int64]task
}

func NewTaskHandler() http.Handler { return &store{data: map[int64]task{}} }
func decode(r *http.Request) (map[string]json.RawMessage, bool) {
	data, e := io.ReadAll(io.LimitReader(r.Body, 4097))
	if e != nil || len(data) > 4096 {
		return nil, false
	}
	dec := json.NewDecoder(strings.NewReader(string(data)))
	var out map[string]json.RawMessage
	if dec.Decode(&out) != nil || out == nil {
		return nil, false
	}
	var extra interface{}
	if dec.Decode(&extra) != io.EOF {
		return nil, false
	}
	return out, true
}
func title(raw json.RawMessage) (string, bool) {
	if string(raw) == "null" {
		return "", false
	}
	var s string
	if json.Unmarshal(raw, &s) != nil {
		return "", false
	}
	s = strings.TrimSpace(s)
	n := utf8.RuneCountInString(s)
	return s, n > 0 && n <= 200
}
func jsonOut(w http.ResponseWriter, status int, v interface{}) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
func (s *store) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path == "/tasks" {
		switch r.Method {
		case "POST":
			obj, ok := decode(r)
			if !ok || len(obj) != 1 {
				w.WriteHeader(400)
				return
			}
			name, ok := title(obj["title"])
			if !ok {
				w.WriteHeader(400)
				return
			}
			s.mu.Lock()
			s.next++
			x := task{s.next, name, false}
			s.data[x.ID] = x
			s.mu.Unlock()
			jsonOut(w, 201, x)
		case "GET":
			s.mu.Lock()
			a := make([]task, 0, len(s.data))
			for _, v := range s.data {
				a = append(a, v)
			}
			s.mu.Unlock()
			sort.Slice(a, func(i, j int) bool { return a[i].ID < a[j].ID })
			jsonOut(w, 200, a)
		default:
			w.WriteHeader(405)
		}
		return
	}
	const prefix = "/tasks/"
	if !strings.HasPrefix(r.URL.Path, prefix) {
		w.WriteHeader(404)
		return
	}
	tail := strings.TrimPrefix(r.URL.Path, prefix)
	id, err := strconv.ParseInt(tail, 10, 64)
	if err != nil || id < 1 || strconv.FormatInt(id, 10) != tail {
		w.WriteHeader(404)
		return
	}
	if r.Method != "GET" && r.Method != "PATCH" && r.Method != "DELETE" {
		w.WriteHeader(405)
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	x, ok := s.data[id]
	if !ok {
		w.WriteHeader(404)
		return
	}
	switch r.Method {
	case "GET":
		jsonOut(w, 200, x)
	case "DELETE":
		delete(s.data, id)
		w.WriteHeader(204)
	case "PATCH":
		obj, ok := decode(r)
		if !ok || len(obj) == 0 || len(obj) > 2 {
			w.WriteHeader(400)
			return
		}
		for k, v := range obj {
			switch k {
			case "title":
				name, ok := title(v)
				if !ok {
					w.WriteHeader(400)
					return
				}
				x.Title = name
			case "completed":
				if string(v) == "null" || json.Unmarshal(v, &x.Completed) != nil {
					w.WriteHeader(400)
					return
				}
			default:
				w.WriteHeader(400)
				return
			}
		}
		s.data[id] = x
		jsonOut(w, 200, x)
	}
}
