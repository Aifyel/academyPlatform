package solution

import (
 "io"
 "net/http"
 "net/http/httptest"
 "strings"
 "testing"
)

func TestHealthHandlerHead(t *testing.T) {
 recorder := httptest.NewRecorder()
 request := httptest.NewRequest(http.MethodHead, "http://example.test/health", nil)
 HealthHandler(recorder, request)
 response := recorder.Result()
 defer response.Body.Close()
 body, err := io.ReadAll(response.Body)
 if err != nil { t.Fatal(err) }
 if response.StatusCode != http.StatusOK || len(body) != 0 { t.Errorf("HEAD = %d, %q; want 200 and no body", response.StatusCode, body) }
 if got := response.Header.Get("Content-Type"); got != "text/plain; charset=utf-8" { t.Errorf("HEAD Content-Type = %q", got) }
 if got := response.Header.Get("Content-Length"); got != "3" { t.Errorf("HEAD Content-Length = %q; want GET representation size 3", got) }
}

func TestHealthHandlerUnsupportedMethods(t *testing.T) {
 for _, method := range []string{http.MethodPost, http.MethodPut, http.MethodDelete, http.MethodOptions, "get"} {
  t.Run(method, func(t *testing.T) {
   recorder := httptest.NewRecorder()
   HealthHandler(recorder, httptest.NewRequest(method, "http://example.test/health", nil))
   response := recorder.Result()
   defer response.Body.Close()
   if response.StatusCode != http.StatusMethodNotAllowed { t.Errorf("%s status = %d; want 405", method, response.StatusCode) }
   allowed := map[string]bool{}
   parts := strings.Split(strings.Join(response.Header.Values("Allow"), ","), ",")
   for _, part := range parts { allowed[strings.TrimSpace(part)] = true }
   if len(parts) != 2 || len(allowed) != 2 || !allowed[http.MethodGet] || !allowed[http.MethodHead] { t.Errorf("%s Allow = %q; want GET, HEAD", method, response.Header.Values("Allow")) }
  })
 }
}

func TestHealthHandlerRoutingInput(t *testing.T) {
 for _, path := range []string{"http://example.test/health?probe=1", "http://example.test/other"} {
  recorder := httptest.NewRecorder()
  HealthHandler(recorder, httptest.NewRequest(http.MethodGet, path, nil))
  response := recorder.Result()
  body, err := io.ReadAll(response.Body)
  response.Body.Close()
  if err != nil || response.StatusCode != http.StatusOK || string(body) != "ok\n" { t.Errorf("GET %s = %d, %q, %v; want 200, ok\\n", path, response.StatusCode, body, err) }
 }
}
