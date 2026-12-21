package solution

import (
    "testing"
    "time"
)

func TestParseTimeoutSecondsEdges(t *testing.T) {
    if got, err := ParseTimeoutSeconds(""); err != nil || got != 30*time.Second {
        t.Errorf("empty = %v, %v; want 30s, nil", got, err)
    }
    for _, raw := range []string{"0", "301", "-5", "abc"} {
        if got, err := ParseTimeoutSeconds(raw); err == nil || got != 0 {
            t.Errorf("ParseTimeoutSeconds(%q) = %v, %v; want 0, error", raw, got, err)
        }
    }
}
