package solution

import (
    "net/http"
    "net/http/httptest"
    "testing"
)

func TestEchoHeaderMissing(t *testing.T) {
    rec := httptest.NewRecorder()
    EchoHeaderHandler(rec, httptest.NewRequest(http.MethodGet, "http://example.test/", nil))
    if rec.Code != http.StatusBadRequest {
        t.Errorf("missing header status = %d, want 400", rec.Code)
    }
}
