package solution

import (
    "context"
    "testing"
)

func TestIsCancelledExample(t *testing.T) {
    ctx, cancel := context.WithCancel(context.Background())
    cancel()
    if !IsCancelled(ctx) {
        t.Fatal("cancelled context reported active")
    }
}
