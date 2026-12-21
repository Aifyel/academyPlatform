package workerpool

import (
	"context"
	"errors"
	"reflect"
	"sync/atomic"
	"testing"
	"time"
)

func TestOrderAndEmpty(t *testing.T) {
	got, err := Map(context.Background(), []int{3, 1, 2}, 2, func(_ context.Context, n int) (int, error) { return n * n, nil })
	if err != nil || !reflect.DeepEqual(got, []int{9, 1, 4}) {
		t.Fatalf("got %v %v", got, err)
	}
	got, err = Map(context.Background(), nil, 2, func(_ context.Context, n int) (int, error) { return n, nil })
	if err != nil || len(got) != 0 {
		t.Fatalf("empty: %v %v", got, err)
	}
}
func TestBoundsAndCancellation(t *testing.T) {
	fn := func(_ context.Context, n int) (int, error) { return n, nil }
	for _, workers := range []int{0, 33} {
		if _, err := Map(context.Background(), nil, workers, fn); err == nil {
			t.Fatal("invalid workers accepted")
		}
	}
	if _, err := Map(context.Background(), nil, 1, nil); err == nil {
		t.Fatal("nil function accepted")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := Map(ctx, []int{1}, 1, fn); !errors.Is(err, context.Canceled) {
		t.Fatalf("got %v", err)
	}
}
func TestErrorCancelsAndNoPartialResults(t *testing.T) {
	boom := errors.New("boom")
	out, err := Map(context.Background(), []int{1, 2, 3}, 1, func(_ context.Context, n int) (int, error) {
		if n == 2 {
			return 0, boom
		}
		return n, nil
	})
	if !errors.Is(err, boom) || out != nil {
		t.Fatalf("got %v %v", out, err)
	}
}
func TestBoundedConcurrencyAndWait(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	started := make(chan struct{}, 4)
	release := make(chan struct{})
	done := make(chan error, 1)
	var active, max atomic.Int32
	go func() {
		_, err := Map(ctx, []int{1, 2, 3, 4}, 2, func(ctx context.Context, n int) (int, error) {
			x := active.Add(1)
			defer active.Add(-1)
			for {
				old := max.Load()
				if x <= old || max.CompareAndSwap(old, x) {
					break
				}
			}
			started <- struct{}{}
			select {
			case <-release:
				return n, nil
			case <-ctx.Done():
				return 0, ctx.Err()
			}
		})
		done <- err
	}()
	for i := 0; i < 2; i++ {
		select {
		case <-started:
		case <-ctx.Done():
			t.Fatal("workers did not start")
		}
	}
	if x := active.Load(); x != 2 {
		t.Fatalf("active = %d", x)
	}
	select {
	case <-done:
		t.Fatal("returned while workers blocked")
	default:
	}
	close(release)
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-ctx.Done():
		t.Fatal("workers did not finish")
	}
	if max.Load() > 2 || active.Load() != 0 {
		t.Fatalf("max=%d active=%d", max.Load(), active.Load())
	}
}
func TestActiveWorkerObservesCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	started := make(chan struct{})
	done := make(chan error, 1)
	go func() {
		_, err := Map(ctx, []int{1, 2}, 1, func(ctx context.Context, _ int) (int, error) { close(started); <-ctx.Done(); return 0, ctx.Err() })
		done <- err
	}()
	select {
	case <-started:
	case <-time.After(5 * time.Second):
		cancel()
		t.Fatal("worker did not start")
	}
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("did not finish")
	}
}
