package solution

import (
 "encoding/json"
 "io"
 "net/http"
 "net/http/httptest"
 "strings"
 "testing"
)

func tagRequest(method, body, contentType string) *http.Request {
 request := httptest.NewRequest(method, "http://example.test/tags", strings.NewReader(body))
 if contentType != "" { request.Header.Set("Content-Type", contentType) }
 return request
}

func TestValidateTagExample(t *testing.T) {
 recorder := httptest.NewRecorder()
 ValidateTagHandler(recorder, tagRequest(http.MethodPost, `{"name":"go-1"}`, "application/json"))
 response := recorder.Result()
 defer response.Body.Close()
 if response.StatusCode != http.StatusOK { t.Fatalf("status = %d; want 200", response.StatusCode) }
 if got := response.Header.Get("Content-Type"); got != "application/json; charset=utf-8" { t.Errorf("Content-Type = %q", got) }
 decoder := json.NewDecoder(response.Body)
 var got map[string]any
 if err := decoder.Decode(&got); err != nil || len(got) != 1 || got["name"] != "go-1" { t.Errorf("body = %+v, %v; want only name go-1", got, err) }
 var extra any
 if err := decoder.Decode(&extra); err != io.EOF { t.Errorf("response must contain exactly one JSON value, got %v", err) }
}
