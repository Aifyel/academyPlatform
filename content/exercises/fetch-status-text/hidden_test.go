package solution

import (
    "context"
    "net/http"
    "net/http/httptest"
    "testing"
)

func TestFetchStatusTextNon200(t *testing.T) {
    server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
        w.WriteHeader(http.StatusTeapot)
        _, _ = w.Write([]byte("teapot"))
    }))
    defer server.Close()
    status, body, err := FetchStatusText(context.Background(), server.URL)
    if err == nil || status != http.StatusTeapot || body != "teapot" {
        t.Fatalf("non-200 = %d, %q, %v; want 418, teapot, error", status, body, err)
    }
}
