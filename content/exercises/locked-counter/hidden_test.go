package solution

import (
    "sync"
    "testing"
)

func TestLockedCounterConcurrent(t *testing.T) {
    var c LockedCounter
    var wg sync.WaitGroup
    for i := 0; i < 50; i++ {
        wg.Add(1)
        go func() { defer wg.Done(); c.Inc() }()
    }
    wg.Wait()
    if got := c.Value(); got != 50 {
        t.Errorf("concurrent Value = %d, want 50", got)
    }
}
