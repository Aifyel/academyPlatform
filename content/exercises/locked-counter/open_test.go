package solution

import "testing"

func TestLockedCounterExample(t *testing.T) {
    var c LockedCounter
    c.Inc(); c.Inc()
    if got := c.Value(); got != 2 {
        t.Fatalf("Value = %d, want 2", got)
    }
}
