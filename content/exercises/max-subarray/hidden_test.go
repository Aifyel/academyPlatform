package solution

import "testing"

func TestMaxSubArrayEdges(t *testing.T) {
	if got := MaxSubArray([]int{1}); got != 1 {
		t.Fatalf("single = %d, want 1", got)
	}
	if got := MaxSubArray([]int{-5}); got != -5 {
		t.Fatalf("single negative = %d, want -5", got)
	}
	if got := MaxSubArray([]int{-2, -3, -1}); got != -1 {
		t.Fatalf("all negative = %d, want -1", got)
	}
	if got := MaxSubArray([]int{5, 4, -1, 7, 8}); got != 23 {
		t.Fatalf("growing = %d, want 23", got)
	}
}
