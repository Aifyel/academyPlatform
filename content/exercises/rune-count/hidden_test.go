package solution

import "testing"

func TestRuneCountEdges(t *testing.T) {
    if got := RuneCount(""); got != 0 {
        t.Errorf("empty = %d, want 0", got)
    }
    if got := RuneCount("Go-язык"); got != 7 {
        t.Errorf("mixed = %d, want 7", got)
    }
}
