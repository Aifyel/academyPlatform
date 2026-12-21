package service

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"sync"
	"testing"
	"time"
)

type observedListener struct {
	net.Listener
	once   sync.Once
	closed chan struct{}
}

func (l *observedListener) Close() error {
	err := l.Listener.Close()
	l.once.Do(func() { close(l.closed) })
	return err
}
func listen(t *testing.T) *observedListener {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	return &observedListener{Listener: ln, closed: make(chan struct{})}
}
func wait(t *testing.T, ch <-chan struct{}) {
	t.Helper()
	select {
	case <-ch:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out")
	}
}
func result(t *testing.T, ch <-chan error) error {
	t.Helper()
	select {
	case err := <-ch:
		return err
	case <-time.After(5 * time.Second):
		t.Fatal("timed out")
		return nil
	}
}
func TestServeGracefulShutdown(t *testing.T) {
	ln := listen(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	entered, release := make(chan struct{}), make(chan struct{})
	t.Cleanup(func() {
		select {
		case <-release:
		default:
			close(release)
		}
	})
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(entered)
		<-release
		_, _ = io.WriteString(w, "ok")
	})
	done := make(chan error, 1)
	go func() { done <- Serve(ctx, ln, handler, 2*time.Second) }()
	clientDone := make(chan error, 1)
	go func() {
		resp, err := http.Get("http://" + ln.Addr().String())
		if err == nil {
			_, err = io.ReadAll(resp.Body)
			resp.Body.Close()
		}
		clientDone <- err
	}()
	wait(t, entered)
	cancel()
	wait(t, ln.closed)
	select {
	case err := <-done:
		t.Fatalf("returned before handler: %v", err)
	default:
	}
	close(release)
	if err := result(t, done); err != nil {
		t.Fatal(err)
	}
	if err := result(t, clientDone); err != nil {
		t.Fatal(err)
	}
}
func TestServeDeadlineClosesConnections(t *testing.T) {
	ln := listen(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	entered, release := make(chan struct{}), make(chan struct{})
	defer close(release)
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { close(entered); <-release })
	done := make(chan error, 1)
	go func() { done <- Serve(ctx, ln, handler, 50*time.Millisecond) }()
	clientDone := make(chan error, 1)
	go func() {
		resp, err := http.Get("http://" + ln.Addr().String())
		if resp != nil {
			resp.Body.Close()
		}
		clientDone <- err
	}()
	wait(t, entered)
	cancel()
	if err := result(t, done); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected shutdown deadline, got %v", err)
	}
	if err := result(t, clientDone); err == nil {
		t.Fatal("expected connection to be closed")
	}
}
func TestInvalidGraceDoesNotTakeListener(t *testing.T) {
	ln := listen(t)
	defer ln.Close()
	if err := Serve(context.Background(), ln, http.NotFoundHandler(), 0); err == nil {
		t.Fatal("expected error")
	}
	select {
	case <-ln.closed:
		t.Fatal("listener unexpectedly closed")
	default:
	}
}
func TestServeReturnsListenerError(t *testing.T) {
	ln := listen(t)
	ln.Close()
	err := Serve(context.Background(), ln, http.NotFoundHandler(), time.Second)
	if err == nil || !errors.Is(err, net.ErrClosed) {
		t.Fatalf("listener error: %v", err)
	}
}

func TestAlreadyCancelledClosesListener(t *testing.T) {
	ln := listen(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := Serve(ctx, ln, http.NotFoundHandler(), time.Second); err != nil {
		t.Fatal(err)
	}
	wait(t, ln.closed)
}
