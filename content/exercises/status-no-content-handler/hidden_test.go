package solution

import (
    "net/http"
    "net/http/httptest"
    "testing"
)

func TestStatusHandlerMethod(t *testing.T) {
    rec := httptest.NewRecorder()
    StatusHandler(rec, httptest.NewRequest(http.MethodPost, "http://example.test/status", nil))
    if rec.Code != http.StatusMethodNotAllowed || rec.Header().Get("Allow") != "GET" {
        t.Fatalf("POST = %d, %q; want 405, GET", rec.Code, rec.Header().Get("Allow"))
    }
}
