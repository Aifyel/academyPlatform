package solution

import (
    "testing"
    "time"
)

func TestSessionNotExpiredEdges(t *testing.T) {
    now := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
    if SessionNotExpired(now, now) {
        t.Error("equality reported as valid session")
    }
    if SessionNotExpired(now.Add(-time.Second), now) {
        t.Error("past expiry reported valid")
    }
}
