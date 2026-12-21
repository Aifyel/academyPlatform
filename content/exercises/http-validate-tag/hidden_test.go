package solution

import (
 "encoding/json"
 "errors"
 "net/http"
 "net/http/httptest"
 "strings"
 "testing"
)

type failingBody struct{}
func (failingBody) Read([]byte) (int, error) { return 0, errors.New("private-read-error") }
func (failingBody) Close() error { return nil }

func tagStatus(t *testing.T, request *http.Request) *httptest.ResponseRecorder {
 t.Helper()
 recorder := httptest.NewRecorder()
 ValidateTagHandler(recorder, request)
 return recorder
}

func TestValidateTagMethodsAndMedia(t *testing.T) {
 recorder := tagStatus(t, tagRequest(http.MethodGet, `{}`, "application/json"))
 if recorder.Code != http.StatusMethodNotAllowed || recorder.Header().Get("Allow") != "POST" { t.Errorf("GET = %d, Allow=%q; want 405, POST", recorder.Code, recorder.Header().Get("Allow")) }
 for _, media := range []string{"", "text/plain", "application/json; charset=iso-8859-1", `application/json; charset=""`, "application/json; broken"} {
  recorder = tagStatus(t, tagRequest(http.MethodPost, `{"name":"go"}`, media))
  if recorder.Code != http.StatusUnsupportedMediaType { t.Errorf("media %q: status %d; want 415", media, recorder.Code) }
 }
 recorder = tagStatus(t, tagRequest(http.MethodPost, `{"name":"go"}`, "Application/JSON; Charset=UTF-8"))
 if recorder.Code != http.StatusOK { t.Errorf("valid media: status %d; want 200", recorder.Code) }
}

func TestValidateTagBodyLimit(t *testing.T) {
 body := `{"name":"go"}`
 for _, tc := range []struct{ size, want int }{{1024, http.StatusOK}, {1025, http.StatusRequestEntityTooLarge}} {
  padded := body + strings.Repeat(" ", tc.size-len(body))
  recorder := tagStatus(t, tagRequest(http.MethodPost, padded, "application/json"))
  if recorder.Code != tc.want { t.Errorf("size %d: status %d; want %d", tc.size, recorder.Code, tc.want) }
 }
 request := tagRequest(http.MethodPost, body+strings.Repeat(" ", 1025-len(body)), "application/json")
 request.ContentLength = 1
 request.Header.Set("Content-Length", "1")
 recorder := tagStatus(t, request)
 if recorder.Code != http.StatusRequestEntityTooLarge { t.Errorf("oversized with false length: status %d; want 413", recorder.Code) }
 recorder = tagStatus(t, tagRequest(http.MethodPost, strings.Repeat("x", 1025), "application/json"))
 if recorder.Code != http.StatusRequestEntityTooLarge { t.Errorf("oversized malformed: status %d; want 413", recorder.Code) }
}

func TestValidateTagInvalidJSON(t *testing.T) {
 for _, body := range []string{"", `null`, `[]`, `{"name":"go","extra":1}`, `{"name":"go"} {"name":"x"}`, `{"name":"go"} x`, `{"name":1}`, "{\"name\":\"" + string([]byte{0xff}) + "\"}"} {
  recorder := tagStatus(t, tagRequest(http.MethodPost, body, "application/json"))
  if recorder.Code != http.StatusBadRequest { t.Errorf("body %q: status %d; want 400", body, recorder.Code) }
 }
}

func TestValidateTagInvalidNames(t *testing.T) {
 for _, body := range []string{`{}`, `{"name":null}`, `{"name":""}`, `{"name":"Go"}`, `{"name":"a_b"}`, `{"name":"go "}`, `{"name":"ёж"}`, `{"name":"` + strings.Repeat("a", 33) + `"}`} {
  recorder := tagStatus(t, tagRequest(http.MethodPost, body, "application/json"))
  if recorder.Code != http.StatusBadRequest { t.Errorf("body %q: status %d; want 400", body, recorder.Code) }
 }
 for _, name := range []string{"-", "0", "a-0", strings.Repeat("a", 32)} {
  recorder := tagStatus(t, tagRequest(http.MethodPost, `{"name":"`+name+`"}`, "application/json"))
  if recorder.Code != http.StatusOK { t.Errorf("valid name %q: status %d; want 200", name, recorder.Code) }
 }
}

func TestValidateTagReadFailure(t *testing.T) {
 request := tagRequest(http.MethodPost, "", "application/json")
 request.Body = failingBody{}
 recorder := tagStatus(t, request)
 if recorder.Code != http.StatusBadRequest { t.Errorf("read error: status %d; want 400", recorder.Code) }
 if strings.Contains(recorder.Body.String(), "private-read-error") { t.Error("internal read error exposed") }
}

func TestValidateTagDecoderSemantics(t *testing.T) {
 recorder := tagStatus(t, tagRequest(http.MethodPost, `{"name":"bad!","NAME":"go"}`, "application/json"))
 if recorder.Code != http.StatusOK { t.Fatalf("duplicate matching fields: status %d; want 200", recorder.Code) }
 var body struct{ Name string `json:"name"` }
 if err := json.NewDecoder(recorder.Body).Decode(&body); err != nil || body.Name != "go" { t.Errorf("body = %+v, %v; want last name go", body, err) }
}
