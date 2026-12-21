package solution

import (
    "net/http"
    "net/http/httptest"
    "testing"
)

func TestRequestIDMiddlewareUnknown(t *testing.T) {
    next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {})
    rec := httptest.NewRecorder()
    RequestIDMiddleware(next).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "http://example.test/", nil))
    if got := rec.Header().Get("X-Request-Id"); got != "unknown" {
        t.Errorf("header = %q, want unknown", got)
    }
}
