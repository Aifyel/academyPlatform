package solution

import (
    "net/http"
    "net/http/httptest"
    "testing"
)

func TestHealthJSONMethod(t *testing.T) {
    rec := httptest.NewRecorder()
    HealthJSONHandler(rec, httptest.NewRequest(http.MethodDelete, "http://example.test/health", nil))
    if rec.Code != http.StatusMethodNotAllowed || rec.Header().Get("Allow") != "GET" {
        t.Fatalf("DELETE = %d, %q; want 405, GET", rec.Code, rec.Header().Get("Allow"))
    }
}
