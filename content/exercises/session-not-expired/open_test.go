package solution

import (
    "testing"
    "time"
)

func TestSessionNotExpiredExample(t *testing.T) {
    now := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
    if !SessionNotExpired(now.Add(time.Hour), now) {
        t.Fatal("future expiry reported expired")
    }
}
