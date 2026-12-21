package solution

import (
    "testing"
    "time"
)

func TestRetryBeforeDeadlineExample(t *testing.T) {
    now := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
    if !RetryBeforeDeadline(now, now.Add(time.Minute), 10*time.Second) {
        t.Fatal("retry within deadline was denied")
    }
}
