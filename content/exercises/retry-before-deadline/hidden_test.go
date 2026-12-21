package solution

import (
    "testing"
    "time"
)

func TestRetryBeforeDeadlineEdges(t *testing.T) {
    now := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
    if RetryBeforeDeadline(now, now.Add(10*time.Second), 10*time.Second) {
        t.Error("retry exactly at deadline was allowed")
    }
    if RetryBeforeDeadline(now, now.Add(time.Hour), 0) {
        t.Error("zero delay was allowed")
    }
}
