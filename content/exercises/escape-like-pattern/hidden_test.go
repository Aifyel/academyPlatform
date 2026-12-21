package solution

import "testing"

func TestEscapeLikeEdges(t *testing.T) {
    if got := EscapeLikePattern("a_b\\c"); got != "a\\_b\\\\c" {
        t.Errorf("EscapeLikePattern = %q", got)
    }
    if got := EscapeLikePattern("plain"); got != "plain" {
        t.Errorf("plain changed to %q", got)
    }
}
