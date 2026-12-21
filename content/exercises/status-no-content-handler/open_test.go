package solution

import (
    "io"
    "net/http"
    "net/http/httptest"
    "testing"
)

func TestStatusHandlerExample(t *testing.T) {
    rec := httptest.NewRecorder()
    StatusHandler(rec, httptest.NewRequest(http.MethodGet, "http://example.test/status", nil))
    body, _ := io.ReadAll(rec.Result().Body)
    if rec.Code != http.StatusNoContent || len(body) != 0 {
        t.Fatalf("GET = %d, body %q; want 204 empty", rec.Code, body)
    }
}
