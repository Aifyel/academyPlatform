package solution

import "testing"

func TestParsePortEdges(t *testing.T) {
    if got, err := ParsePort(""); err != nil || got != 8080 {
        t.Errorf("empty port = %d, %v; want 8080, nil", got, err)
    }
    for _, raw := range []string{"0", "65536", "-1", "abc"} {
        if got, err := ParsePort(raw); err == nil || got != 0 {
            t.Errorf("ParsePort(%q) = %d, %v; want 0, error", raw, got, err)
        }
    }
}
