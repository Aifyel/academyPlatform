package solution

import (
    "context"
    "net/http"
    "net/http/httptest"
    "testing"
)

func TestFetchLimitedExample(t *testing.T) {
    server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write([]byte("hello world")) }))
    defer server.Close()
    got, err := FetchLimitedText(context.Background(), nil, server.URL, 5)
    if err != nil || got != "hello" {
        t.Fatalf("FetchLimitedText = %q, %v; want hello, nil", got, err)
    }
}
