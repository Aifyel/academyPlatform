package solution

import "testing"

func TestParseCursorEdges(t *testing.T) {
    if got, err := ParseCursor(""); err != nil || got != 0 {
        t.Errorf("empty cursor = %d, %v; want 0, nil", got, err)
    }
    for _, raw := range []string{"-1", "abc", "1.5"} {
        if _, err := ParseCursor(raw); err == nil {
            t.Errorf("ParseCursor(%q) did not return error", raw)
        }
    }
}
