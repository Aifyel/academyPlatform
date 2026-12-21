package solution

import (
    "io"
    "net/http"
    "net/http/httptest"
    "testing"
)

func TestEchoHeaderExample(t *testing.T) {
    rec := httptest.NewRecorder()
    req := httptest.NewRequest(http.MethodGet, "http://example.test/", nil)
    req.Header.Set("X-Check", "yes")
    EchoHeaderHandler(rec, req)
    body, _ := io.ReadAll(rec.Result().Body)
    if rec.Code != 200 || string(body) != "yes" || rec.Header().Get("X-Check") != "yes" {
        t.Fatalf("response = %d, %q, header %q", rec.Code, body, rec.Header().Get("X-Check"))
    }
}
