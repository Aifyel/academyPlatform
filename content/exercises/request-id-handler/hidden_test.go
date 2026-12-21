package solution

import (
    "net/http"
    "net/http/httptest"
    "testing"
)

func TestRequestIDUnknown(t *testing.T) {
    rec := httptest.NewRecorder()
    RequestIDHandler(rec, httptest.NewRequest(http.MethodPost, "http://example.test/", nil))
    if rec.Header().Get("X-Request-Id") != "unknown" {
        t.Errorf("missing id became %q, want unknown", rec.Header().Get("X-Request-Id"))
    }
}
