package solution

import "testing"

func TestKthSmallestExample(t *testing.T) {
	if got := KthSmallest([]int{3, 2, 1, 5, 6, 4}, 2); got != 2 {
		t.Fatalf("KthSmallest = %d, want 2", got)
	}
}
