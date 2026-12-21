package solution

import "testing"

func TestClampIntExample(t *testing.T) {
    if got := ClampInt(5, 0, 10); got != 5 {
        t.Fatalf("ClampInt = %d, want 5", got)
    }
}
