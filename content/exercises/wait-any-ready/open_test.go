package solution

import (
    "context"
    "testing"
    "time"
)

func TestWaitAnyExample(t *testing.T) {
    ready := make(chan struct{}, 1)
    ready <- struct{}{}
    ctx, cancel := context.WithTimeout(context.Background(), time.Second)
    defer cancel()
    if err := WaitAny(ctx, nil, ready); err != nil {
        t.Fatalf("WaitAny error = %v, want nil", err)
    }
}
