package solution

import (
    "context"
    "testing"
)

func TestWaitAnyCancelled(t *testing.T) {
    ctx, cancel := context.WithCancel(context.Background())
    cancel()
    err := WaitAny(ctx, nil, nil)
    if err != context.Canceled {
        t.Fatalf("WaitAny cancelled error = %v, want context.Canceled", err)
    }
}
