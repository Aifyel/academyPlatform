package solution

import "testing"

func TestMaxOrderedExample(t *testing.T) {
    if got := Max(2, 5); got != 5 {
        t.Fatalf("Max(2, 5) = %d, want 5", got)
    }
}
