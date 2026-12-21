package solution

import (
    "net/http"
    "net/http/httptest"
    "testing"
)

func TestEchoMethodRejected(t *testing.T) {
    rec := httptest.NewRecorder()
    EchoMethodHandler(rec, httptest.NewRequest(http.MethodPost, "http://example.test/", nil))
    if rec.Code != http.StatusMethodNotAllowed || rec.Header().Get("Allow") != "GET" {
        t.Fatalf("POST = %d, Allow %q; want 405, GET", rec.Code, rec.Header().Get("Allow"))
    }
}
