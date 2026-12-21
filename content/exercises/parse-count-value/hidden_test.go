package solution

import "testing"

func TestParseCountEdges(t *testing.T) {
    for _, raw := range []string{"", "-1", "1001", "abc"} {
        if got, err := ParseCount(raw); err == nil || got != 0 {
            t.Errorf("ParseCount(%q) = %d, %v; want 0, error", raw, got, err)
        }
    }
    if got, err := ParseCount("1000"); err != nil || got != 1000 {
        t.Errorf("upper bound = %d, %v; want 1000, nil", got, err)
    }
}
