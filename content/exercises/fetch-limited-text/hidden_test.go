package solution

import (
    "context"
    "net/http"
    "net/http/httptest"
    "testing"
)

func TestFetchLimitedNon200(t *testing.T) {
    server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusBadGateway) }))
    defer server.Close()
    got, err := FetchLimitedText(context.Background(), server.Client(), server.URL, 100)
    if err == nil || got != "" {
        t.Fatalf("non-200 = %q, %v; want empty, error", got, err)
    }
}
