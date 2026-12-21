package solution

import "testing"

func TestFirstOrZeroExample(t *testing.T) {
    if got := FirstOrZero([]int{7, 8}); got != 7 {
        t.Fatalf("FirstOrZero = %d, want 7", got)
    }
}
