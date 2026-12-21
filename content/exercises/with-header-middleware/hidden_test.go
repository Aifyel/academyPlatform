package solution

import (
    "net/http"
    "net/http/httptest"
    "testing"
)

func TestWithHeaderMissingNextBody(t *testing.T) {
    next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write([]byte("body")) })
    rec := httptest.NewRecorder()
    WithHeader(next).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "http://example.test/", nil))
    if rec.Body.String() != "body" {
        t.Errorf("body = %q, want body", rec.Body.String())
    }
}
