package solution

import "testing"

func TestFirstOrZeroGenericEdges(t *testing.T) {
    if got := FirstOrZero([]int{}, -1); got != -1 {
        t.Errorf("empty int = %d, want -1", got)
    }
    if got := FirstOrZero([]int(nil), 9); got != 9 {
        t.Errorf("nil int = %d, want 9", got)
    }
}
