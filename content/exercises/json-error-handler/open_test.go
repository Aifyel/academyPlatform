package solution

import (
    "io"
    "net/http"
    "net/http/httptest"
    "testing"
)

func TestJSONErrorExample(t *testing.T) {
    rec := httptest.NewRecorder()
    JSONErrorHandler(rec, httptest.NewRequest(http.MethodGet, "http://example.test/bad", nil))
    body, _ := io.ReadAll(rec.Result().Body)
    if rec.Code != http.StatusBadRequest || string(body) != `{"error":"bad request"}` {
        t.Fatalf("response = %d, %s", rec.Code, body)
    }
}
