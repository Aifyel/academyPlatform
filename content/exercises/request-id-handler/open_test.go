package solution

import (
    "net/http"
    "net/http/httptest"
    "testing"
)

func TestRequestIDExample(t *testing.T) {
    rec := httptest.NewRecorder()
    req := httptest.NewRequest(http.MethodGet, "http://example.test/", nil)
    req.Header.Set("X-Request-Id", "req-1")
    RequestIDHandler(rec, req)
    if rec.Code != http.StatusOK || rec.Header().Get("X-Request-Id") != "req-1" {
        t.Fatalf("response = %d, %q; want 200, req-1", rec.Code, rec.Header().Get("X-Request-Id"))
    }
}
