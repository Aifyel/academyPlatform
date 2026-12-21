package solution

import (
    "io"
    "net/http"
    "net/http/httptest"
    "testing"
)

func TestHealthJSONExample(t *testing.T) {
    rec := httptest.NewRecorder()
    HealthJSONHandler(rec, httptest.NewRequest(http.MethodGet, "http://example.test/health", nil))
    body, _ := io.ReadAll(rec.Result().Body)
    if rec.Code != http.StatusOK || string(body) != `{"status":"ok"}` {
        t.Fatalf("response = %d, %s", rec.Code, body)
    }
    if ct := rec.Header().Get("Content-Type"); ct != "application/json" {
        t.Errorf("Content-Type = %q, want application/json", ct)
    }
}
