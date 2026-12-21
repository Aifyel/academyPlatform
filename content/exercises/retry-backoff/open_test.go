package solution

import (
    "testing"
    "time"
)

func TestRetryBackoffExample(t *testing.T) {
    if got := RetryBackoff(2); got != 400*time.Millisecond {
        t.Fatalf("RetryBackoff(2) = %v, want 400ms", got)
    }
}
