package solution

import (
    "context"
    "net/http"
    "net/http/httptest"
    "testing"
)

func TestFetchStatusTextExample(t *testing.T) {
    server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write([]byte("ok")) }))
    defer server.Close()
    status, body, err := FetchStatusText(context.Background(), server.URL)
    if err != nil || status != 200 || body != "ok" {
        t.Fatalf("FetchStatusText = %d, %q, %v; want 200, ok, nil", status, body, err)
    }
}
