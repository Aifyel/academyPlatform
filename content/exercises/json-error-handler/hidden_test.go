package solution

import (
    "net/http"
    "net/http/httptest"
    "testing"
)

func TestJSONErrorContentType(t *testing.T) {
    rec := httptest.NewRecorder()
    JSONErrorHandler(rec, httptest.NewRequest(http.MethodDelete, "http://example.test/bad", nil))
    if ct := rec.Header().Get("Content-Type"); ct != "application/json" {
        t.Errorf("Content-Type = %q, want application/json", ct)
    }
}
