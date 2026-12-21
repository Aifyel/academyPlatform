package solution

import (
    "net/http"
    "net/http/httptest"
    "testing"
)

func TestWithHeaderExample(t *testing.T) {
    next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusTeapot) })
    rec := httptest.NewRecorder()
    WithHeader(next).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "http://example.test/", nil))
    if rec.Code != http.StatusTeapot || rec.Header().Get("X-Seen") != "yes" {
        t.Fatalf("response = %d, X-Seen %q", rec.Code, rec.Header().Get("X-Seen"))
    }
}
