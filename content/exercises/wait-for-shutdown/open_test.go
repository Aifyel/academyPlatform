package solution

import (
    "context"
    "testing"
)

func TestWaitForShutdownExample(t *testing.T) {
    done := make(chan struct{}, 1)
    done <- struct{}{}
    if err := WaitForShutdown(context.Background(), done); err != nil {
        t.Fatalf("WaitForShutdown = %v, want nil", err)
    }
}
