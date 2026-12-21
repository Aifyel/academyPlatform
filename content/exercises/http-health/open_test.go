package solution

import (
 "io"
 "net/http"
 "net/http/httptest"
 "testing"
)

func TestHealthHandlerGet(t *testing.T) {
 recorder := httptest.NewRecorder()
 request := httptest.NewRequest(http.MethodGet, "http://example.test/health", nil)
 HealthHandler(recorder, request)
 response := recorder.Result()
 defer response.Body.Close()
 body, err := io.ReadAll(response.Body)
 if err != nil { t.Fatalf("read body: %v", err) }
 if response.StatusCode != http.StatusOK || string(body) != "ok\n" { t.Errorf("GET = %d, %q; want 200, ok\\n", response.StatusCode, body) }
 if got := response.Header.Get("Content-Type"); got != "text/plain; charset=utf-8" { t.Errorf("Content-Type = %q", got) }
 if got := response.Header.Get("Content-Length"); got != "3" { t.Errorf("Content-Length = %q; want 3", got) }
}
