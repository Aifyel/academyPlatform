package solution

import (
    "io"
    "net/http"
    "net/http/httptest"
    "testing"
)

func TestEchoMethodExample(t *testing.T) {
    rec := httptest.NewRecorder()
    EchoMethodHandler(rec, httptest.NewRequest(http.MethodGet, "http://example.test/", nil))
    body, _ := io.ReadAll(rec.Result().Body)
    if rec.Code != http.StatusOK || string(body) != "GET" {
        t.Fatalf("GET = %d, %q; want 200, GET", rec.Code, body)
    }
}
