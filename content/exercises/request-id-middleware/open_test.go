package solution

import (
    "net/http"
    "net/http/httptest"
    "testing"
)

func TestRequestIDMiddlewareExample(t *testing.T) {
    called := false
    next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { called = true })
    rec := httptest.NewRecorder()
    req := httptest.NewRequest(http.MethodGet, "http://example.test/", nil)
    req.Header.Set("X-Request-Id", "abc")
    RequestIDMiddleware(next).ServeHTTP(rec, req)
    if !called || rec.Header().Get("X-Request-Id") != "abc" {
        t.Fatalf("called=%t, header=%q; want true, abc", called, rec.Header().Get("X-Request-Id"))
    }
}
