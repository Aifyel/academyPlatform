package solution

import "testing"

func TestFirstOrZeroGenericExample(t *testing.T) {
    if got := FirstOrZero([]string{"a", "b"}, "zero"); got != "a" {
        t.Fatalf("FirstOrZero = %q, want a", got)
    }
}
