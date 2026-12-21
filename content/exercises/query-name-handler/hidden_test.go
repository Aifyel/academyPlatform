package solution

import (
    "net/http"
    "net/http/httptest"
    "testing"
)

func TestQueryNameEdges(t *testing.T) {
    rec := httptest.NewRecorder()
    QueryNameHandler(rec, httptest.NewRequest(http.MethodGet, "http://example.test/", nil))
    if rec.Code != http.StatusBadRequest {
        t.Errorf("missing name status = %d, want 400", rec.Code)
    }
    rec = httptest.NewRecorder()
    QueryNameHandler(rec, httptest.NewRequest(http.MethodPost, "http://example.test/?name=Ada", nil))
    if rec.Code != http.StatusMethodNotAllowed || rec.Header().Get("Allow") != "GET" {
        t.Errorf("POST = %d, %q; want 405, GET", rec.Code, rec.Header().Get("Allow"))
    }
}
