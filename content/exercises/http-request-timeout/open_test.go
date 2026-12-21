package solution

import (
    "net/http"
    "net/http/httptest"
    "testing"
    "time"
)

func TestRequestTimeoutCallsNext(t *testing.T) {
    calls := 0
    next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
        calls++
        if _, ok := r.Context().Deadline(); !ok { t.Error("expected deadline") }
        w.Header().Set("X-Handler", "called")
        w.WriteHeader(http.StatusCreated)
        _, _ = w.Write([]byte("ok"))
    })
    request := httptest.NewRequest(http.MethodGet, "/items", nil)
    recorder := httptest.NewRecorder()
    WithRequestTimeout(next, time.Minute).ServeHTTP(recorder, request)
    response := recorder.Result()
    defer response.Body.Close()
    if calls != 1 { t.Errorf("next called %d times; want 1", calls) }
    if response.StatusCode != http.StatusCreated { t.Errorf("status = %d; want 201", response.StatusCode) }
    if response.Header.Get("X-Handler") != "called" || recorder.Body.String() != "ok" { t.Error("response not passed through") }
    if err := request.Context().Err(); err != nil { t.Errorf("parent canceled: %v", err) }
}
