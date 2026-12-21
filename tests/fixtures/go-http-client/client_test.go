package catalogclient

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

type transportFunc func(*http.Request) (*http.Response, error)

func (f transportFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

type trackedBody struct {
	io.Reader
	closed bool
}

func (b *trackedBody) Close() error { b.closed = true; return nil }

type errorReader struct{}

func (errorReader) Read([]byte) (int, error) { return 0, errors.New("read failed") }
func TestFetchItemResponses(t *testing.T) {
	for _, tc := range []struct {
		name, body string
		status     int
		wantErr    bool
	}{
		{"ok", `{"id":4,"name":"Book"}`, 200, false},
		{"status", `{"id":4,"name":"Book"}`, 500, true},
		{"malformed", `{`, 200, true},
		{"trailing JSON", `{"id":4,"name":"Book"}{}`, 200, true},
		{"empty name", `{"id":4,"name":"  "}`, 200, true},
		{"invalid id", `{"id":0,"name":"Book"}`, 200, true},
		{"too large", `{"id":4,"name":"Book"}` + strings.Repeat(" ", int(maxResponseBytes)), 200, true},
		{"exact limit", `{"id":4,"name":"Book"}` + strings.Repeat(" ", int(maxResponseBytes)-len(`{"id":4,"name":"Book"}`)), 200, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			body := &trackedBody{Reader: strings.NewReader(tc.body)}
			calls := 0
			client := &http.Client{Transport: transportFunc(func(r *http.Request) (*http.Response, error) {
				calls++
				if r.Method != "GET" || r.Header.Get("Accept") != "application/json" {
					t.Fatal(r.Method, r.Header)
				}
				return &http.Response{StatusCode: tc.status, Body: body, Header: make(http.Header), Request: r}, nil
			})}
			got, err := FetchItem(context.Background(), client, "http://example.test/item")
			if (err != nil) != tc.wantErr {
				t.Fatalf("item=%+v error=%v", got, err)
			}
			if !tc.wantErr && (got.ID != 4 || got.Name != "Book") {
				t.Fatal(got)
			}
			if !body.closed || calls != 1 {
				t.Fatalf("closed=%v calls=%d", body.closed, calls)
			}
		})
	}
}
func TestErrorsAndCancellation(t *testing.T) {
	if _, err := FetchItem(context.Background(), nil, "http://example.test"); err == nil {
		t.Fatal("nil client")
	}
	if _, err := FetchItem(context.Background(), http.DefaultClient, "://bad"); err == nil {
		t.Fatal("invalid URL")
	}
	body := &trackedBody{Reader: errorReader{}}
	client := &http.Client{Transport: transportFunc(func(r *http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Body: body, Header: make(http.Header), Request: r}, nil
	})}
	if _, err := FetchItem(context.Background(), client, "http://example.test"); err == nil || !body.closed {
		t.Fatal(err, body.closed)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	client = &http.Client{Transport: transportFunc(func(r *http.Request) (*http.Response, error) { return nil, r.Context().Err() })}
	if _, err := FetchItem(ctx, client, "http://example.test"); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
}
func TestLocalHTTPServer(t *testing.T) {
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"id":9,"name":"Local"}`)
	}))
	defer server.Close()
	item, err := FetchItem(context.Background(), server.Client(), server.URL)
	if err != nil || item.ID != 9 || item.Name != "Local" || calls.Load() != 1 {
		t.Fatal(item, err, calls.Load())
	}
}
