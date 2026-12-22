package solution

import "testing"

func TestLowerBoundExample(t *testing.T) {
	if got := LowerBound([]int{1, 2, 4, 4, 5}, 4); got != 2 {
		t.Fatalf("LowerBound(4) = %d, want 2", got)
	}
}
