package solution

import "testing"

func TestFirstOrZeroEmpty(t *testing.T) {
    if got := FirstOrZero(nil); got != 0 {
        t.Errorf("FirstOrZero(nil) = %d, want 0", got)
    }
    if got := FirstOrZero([]int{}); got != 0 {
        t.Errorf("FirstOrZero(empty) = %d, want 0", got)
    }
}
