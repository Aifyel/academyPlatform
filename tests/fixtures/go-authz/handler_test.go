package authz

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

type fakeStore struct {
	task       Task
	err        error
	calls      int
	tenant, id string
}

func (f *fakeStore) FindTask(ctx context.Context, tenant, id string) (Task, error) {
	f.calls++
	f.tenant, f.id = tenant, id
	return f.task, f.err
}
func invoke(h Handler, method, id string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, "/tasks/"+id, nil)
	req.SetPathValue("id", id)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	return w
}
func TestAuthorization(t *testing.T) {
	base := Task{ID: "task-1", TenantID: "org-1", OwnerID: "alice", Title: "private title"}
	for _, tc := range []struct {
		name        string
		principal   Principal
		ok          bool
		task        Task
		storeErr    error
		want, calls int
	}{
		{"owner", Principal{"alice", "org-1", "member"}, true, base, nil, 200, 1},
		{"other member", Principal{"bob", "org-1", "member"}, true, base, nil, 404, 1},
		{"admin", Principal{"bob", "org-1", "admin"}, true, base, nil, 200, 1},
		{"other tenant", Principal{"alice", "org-2", "admin"}, true, base, nil, 404, 1},
		{"wrong returned id", Principal{"alice", "org-1", "member"}, true, Task{ID: "wrong", TenantID: "org-1", OwnerID: "alice", Title: "private title"}, nil, 404, 1},
		{"not found", Principal{"alice", "org-1", "member"}, true, Task{}, ErrNotFound, 404, 1},
		{"wrapped not found", Principal{"alice", "org-1", "member"}, true, Task{}, errors.Join(errors.New("wrapped"), ErrNotFound), 404, 1},
		{"store error", Principal{"alice", "org-1", "member"}, true, Task{}, errors.New("internal secret"), 500, 1},
		{"unverified", Principal{"alice", "org-1", "admin"}, false, base, nil, 401, 0},
		{"empty subject", Principal{"", "org-1", "admin"}, true, base, nil, 401, 0},
		{"invalid tenant", Principal{"alice", "org/1", "admin"}, true, base, nil, 401, 0},
		{"unknown role", Principal{"alice", "org-1", "superuser"}, true, base, nil, 403, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := &fakeStore{task: tc.task, err: tc.storeErr}
			h := Handler{Tasks: store, Resolve: func(*http.Request) (Principal, bool) { return tc.principal, tc.ok }}
			rec := invoke(h, http.MethodGet, "task-1")
			if rec.Code != tc.want || store.calls != tc.calls {
				t.Fatalf("status=%d body=%s calls=%d", rec.Code, rec.Body, store.calls)
			}
			if rec.Header().Get("Cache-Control") != "no-store" {
				t.Fatal(rec.Header())
			}
			if tc.calls > 0 && (store.tenant != tc.principal.TenantID || store.id != "task-1") {
				t.Fatal(store)
			}
			if tc.want == http.StatusOK {
				var body map[string]any
				if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
					t.Fatal(err)
				}
				if len(body) != 2 || body["id"] != "task-1" || body["title"] != "private title" {
					t.Fatal(body)
				}
			} else if strings.Contains(rec.Body.String(), "private title") || strings.Contains(rec.Body.String(), "internal secret") {
				t.Fatal("data leaked", rec.Body)
			}
			if tc.want == 401 && rec.Header().Get("WWW-Authenticate") != `Bearer realm="tasks"` {
				t.Fatal(rec.Header())
			}
		})
	}
}
func TestRejectBeforeStorage(t *testing.T) {
	store := &fakeStore{}
	h := Handler{Tasks: store, Resolve: func(*http.Request) (Principal, bool) { return Principal{"alice", "org-1", "member"}, true }}
	for _, id := range []string{"", "UPPER", "x/y", strings.Repeat("a", 65)} {
		if rec := invoke(h, http.MethodGet, id); rec.Code != 404 {
			t.Fatal(id, rec.Code)
		}
	}
	rec := invoke(h, http.MethodPost, "task-1")
	if rec.Code != 405 || rec.Header().Get("Allow") != "GET" {
		t.Fatal(rec.Code, rec.Header())
	}
	if store.calls != 0 {
		t.Fatal(store.calls)
	}
	if rec = invoke(Handler{}, http.MethodGet, "task-1"); rec.Code != 500 {
		t.Fatal(rec.Code)
	}
}
func TestMuxPathParameter(t *testing.T) {
	store := &fakeStore{task: Task{ID: "task-1", TenantID: "org-1", OwnerID: "alice", Title: "ok"}}
	mux := http.NewServeMux()
	mux.Handle("/tasks/{id}", Handler{Tasks: store, Resolve: func(*http.Request) (Principal, bool) { return Principal{"alice", "org-1", "member"}, true }})
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest("GET", "/tasks/task-1", nil))
	if rec.Code != 200 || store.id != "task-1" {
		t.Fatal(rec.Code, store.id)
	}
}
