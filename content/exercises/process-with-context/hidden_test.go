package solution

import (
    "context"
    "errors"
    "testing"
)

func TestProcessWithContextCancelled(t *testing.T) {
    ctx, cancel := context.WithCancel(context.Background())
    cancel()
    got, err := ProcessWithContext(ctx, []int{2}, 2)
    if got != nil || !errors.Is(err, context.Canceled) {
        t.Fatalf("cancelled = %v, %v; want nil, context.Canceled", got, err)
    }
    got, err = ProcessWithContext(context.Background(), nil, 0)
    if err != nil || got == nil || len(got) != 0 {
        t.Fatalf("empty = %v, %v; want non-nil empty, nil", got, err)
    }
}
