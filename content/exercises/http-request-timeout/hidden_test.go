package solution

import (
    "context"
    "errors"
    "net/http"
    "net/http/httptest"
    "testing"
    "time"
)

type requestTimeoutKey struct{}

func TestRequestTimeoutContextAndCancel(t *testing.T) {
    parent := context.WithValue(context.Background(), requestTimeoutKey{}, "value")
    request := httptest.NewRequest(http.MethodPost, "/items?q=1", nil).WithContext(parent)
    request.Header.Set("X-Trace", "trace")
    var child context.Context
    before := time.Now()
    next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
        child = r.Context()
        if r == request { t.Error("expected a request with derived context") }
        if r.Method != request.Method || r.URL.String() != request.URL.String() || r.Header.Get("X-Trace") != "trace" { t.Error("request data changed") }
        if r.Context().Value(requestTimeoutKey{}) != "value" { t.Error("parent value missing") }
        deadline, ok := r.Context().Deadline()
        if !ok || deadline.Before(before.Add(59*time.Second)) || deadline.After(time.Now().Add(61*time.Second)) { t.Errorf("deadline = %v, %v", deadline, ok) }
    })
    WithRequestTimeout(next, time.Minute).ServeHTTP(httptest.NewRecorder(), request)
    if child == nil { t.Fatal("next was not called") }
    if !errors.Is(child.Err(), context.Canceled) { t.Errorf("child error = %v; expected canceled after return", child.Err()) }
    if parent.Err() != nil { t.Errorf("parent canceled: %v", parent.Err()) }
}

func TestRequestTimeoutParentDeadline(t *testing.T) {
    parent, cancel := context.WithTimeout(context.Background(), 20*time.Second)
    defer cancel()
    expected, _ := parent.Deadline()
    req := httptest.NewRequest(http.MethodGet, "/", nil).WithContext(parent)
    var got time.Time
    WithRequestTimeout(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) { got, _ = r.Context().Deadline() }), time.Minute).ServeHTTP(httptest.NewRecorder(), req)
    if !got.Equal(expected) { t.Errorf("deadline = %v; want parent deadline %v", got, expected) }
    if parent.Err() != nil { t.Errorf("parent canceled: %v", parent.Err()) }
}

func TestRequestTimeoutCanceledParentAndZero(t *testing.T) {
    canceled, cancel := context.WithCancel(context.Background())
    cancel()
    for _, tc := range []struct { name string; parent context.Context; duration time.Duration; want error }{
        {"parent", canceled, time.Minute, context.Canceled},
        {"zero", context.Background(), 0, context.DeadlineExceeded},
        {"negative", context.Background(), -time.Second, context.DeadlineExceeded},
    } {
        t.Run(tc.name, func(t *testing.T) {
            calls := 0
            req := httptest.NewRequest(http.MethodGet, "/", nil).WithContext(tc.parent)
            WithRequestTimeout(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
                calls++
                if !errors.Is(r.Context().Err(), tc.want) { t.Errorf("context error = %v; want %v", r.Context().Err(), tc.want) }
            }), tc.duration).ServeHTTP(httptest.NewRecorder(), req)
            if calls != 1 { t.Errorf("calls = %d; want 1", calls) }
        })
    }
}

func TestRequestTimeoutMultipleRequests(t *testing.T) {
    var contexts []context.Context
    h := WithRequestTimeout(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) { contexts = append(contexts, r.Context()) }), time.Minute)
    for i := 0; i < 2; i++ { h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/", nil)) }
    if len(contexts) != 2 || contexts[0] == contexts[1] { t.Fatal("each request must have its own context") }
    for _, ctx := range contexts { if !errors.Is(ctx.Err(), context.Canceled) { t.Errorf("context error = %v", ctx.Err()) } }
}

func TestRequestTimeoutPanicStillCancels(t *testing.T) {
    sentinel := errors.New("sentinel panic")
    var child context.Context
    func() {
        defer func() {
            if got := recover(); got != sentinel { t.Errorf("panic = %v; want sentinel", got) }
        }()
        next := http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) { child = r.Context(); panic(sentinel) })
        WithRequestTimeout(next, time.Minute).ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/", nil))
    }()
    if child == nil || !errors.Is(child.Err(), context.Canceled) { t.Errorf("child not canceled after panic: %v", child) }
}

func TestRequestTimeoutPropagatesParentCancel(t *testing.T) {
    parent, cancel := context.WithCancel(context.Background())
    defer cancel()
    request := httptest.NewRequest(http.MethodGet, "/", nil).WithContext(parent)
    calls := 0
    next := http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
        calls++
        cancel()
        if !errors.Is(r.Context().Err(), context.Canceled) { t.Errorf("child error = %v; want canceled", r.Context().Err()) }
    })
    WithRequestTimeout(next, time.Minute).ServeHTTP(httptest.NewRecorder(), request)
    if calls != 1 { t.Errorf("calls = %d; want 1", calls) }
}
