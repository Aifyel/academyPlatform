package solution

import (
    "testing"
    "time"
)

func TestRetryBackoffEdges(t *testing.T) {
    if got := RetryBackoff(-1); got != 100*time.Millisecond {
        t.Errorf("negative attempt = %v, want 100ms", got)
    }
    if got := RetryBackoff(100); got != 2*time.Second {
        t.Errorf("huge attempt = %v, want capped 2s", got)
    }
}
