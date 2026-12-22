package solution

import "testing"

func TestLowerBoundEdges(t *testing.T) {
	if got := LowerBound([]int{1, 2, 4, 4, 5}, 3); got != 2 {
		t.Fatalf("LowerBound(3) = %d, want 2", got)
	}
	if got := LowerBound([]int{1, 2, 4, 4, 5}, 0); got != 0 {
		t.Fatalf("LowerBound(0) = %d, want 0", got)
	}
	if got := LowerBound([]int{1, 2, 4, 4, 5}, 6); got != 5 {
		t.Fatalf("LowerBound(6) = %d, want 5", got)
	}
	if got := LowerBound([]int{}, 5); got != 0 {
		t.Fatalf("LowerBound(empty) = %d, want 0", got)
	}
}
