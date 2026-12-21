package solution

import (
    "testing"
    "time"
)

func TestRemainingDrainEdges(t *testing.T) {
    start := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
    if got := RemainingDrainTime(start, start.Add(time.Hour), 10*time.Second); got != 0 {
        t.Errorf("overrun = %v, want 0", got)
    }
    if got := RemainingDrainTime(start, start, 0); got != 0 {
        t.Errorf("zero budget = %v, want 0", got)
    }
}
