package solution

import "testing"

func TestMaxWindowSumEdges(t *testing.T) {
	if got := MaxWindowSum([]int{5, -1, 5}, 3); got != 9 {
		t.Fatalf("whole slice = %d, want 9", got)
	}
	if got := MaxWindowSum([]int{-5, -2, -3}, 2); got != -5 {
		t.Fatalf("all negative = %d, want -5", got)
	}
	if got := MaxWindowSum([]int{1, 2}, 0); got != 0 {
		t.Fatalf("k=0 = %d, want 0", got)
	}
	if got := MaxWindowSum([]int{1, 2}, 3); got != 0 {
		t.Fatalf("k>len = %d, want 0", got)
	}
}
