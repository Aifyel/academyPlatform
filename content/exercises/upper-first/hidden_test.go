package solution

import "testing"

func TestUpperFirstEdges(t *testing.T) {
    if got := UpperFirst(""); got != "" {
        t.Errorf("empty = %q, want empty", got)
    }
    if got := UpperFirst("Go"); got != "Go" {
        t.Errorf("already upper = %q, want Go", got)
    }
    if got := UpperFirst("\xff"); got != "\xff" {
        t.Errorf("invalid utf8 changed to %q", got)
    }
}
