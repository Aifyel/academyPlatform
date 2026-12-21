package solution

import (
    "io"
    "net/http"
    "net/http/httptest"
    "testing"
)

func TestQueryNameExample(t *testing.T) {
    rec := httptest.NewRecorder()
    QueryNameHandler(rec, httptest.NewRequest(http.MethodGet, "http://example.test/?name=Ada", nil))
    body, _ := io.ReadAll(rec.Result().Body)
    if rec.Code != http.StatusOK || string(body) != "Ada" {
        t.Fatalf("response = %d, %q; want 200, Ada", rec.Code, body)
    }
}
