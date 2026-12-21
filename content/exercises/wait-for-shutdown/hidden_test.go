package solution

import (
    "context"
    "testing"
)

func TestWaitForShutdownCancelled(t *testing.T) {
    ctx, cancel := context.WithCancel(context.Background())
    cancel()
    err := WaitForShutdown(ctx, nil)
    if err != context.Canceled {
        t.Fatalf("cancelled error = %v, want context.Canceled", err)
    }
}
