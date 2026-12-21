package solution

import "testing"

func TestEscapeLikeExample(t *testing.T) {
    if got := EscapeLikePattern("50%"); got != "50\\%" {
        t.Fatalf("EscapeLikePattern = %q, want 50\\%%", got)
    }
}
