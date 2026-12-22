package solution

import "testing"

func TestKthSmallestEdges(t *testing.T) {
	if got := KthSmallest([]int{3, 2, 3, 1, 2, 4, 5, 5, 6}, 4); got != 3 {
		t.Fatalf("KthSmallest with duplicates = %d, want 3", got)
	}
	if got := KthSmallest([]int{7, 3, 9}, 1); got != 3 {
		t.Fatalf("KthSmallest k=1 = %d, want 3", got)
	}
	input := []int{4, 1, 3}
	_ = KthSmallest(input, 2)
	if input[0] != 4 || input[1] != 1 || input[2] != 3 {
		t.Fatalf("input was mutated: %v", input)
	}
}
