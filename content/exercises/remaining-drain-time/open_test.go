package solution

import (
    "testing"
    "time"
)

func TestRemainingDrainExample(t *testing.T) {
    start := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
    got := RemainingDrainTime(start, start.Add(3*time.Second), 10*time.Second)
    if got != 7*time.Second {
        t.Fatalf("RemainingDrainTime = %v, want 7s", got)
    }
}
