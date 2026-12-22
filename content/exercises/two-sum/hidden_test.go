package solution

import "testing"

func TestTwoSumEdges(t *testing.T) {
	if got := TwoSum([]int{3, 2, 4}, 6); got != [2]int{1, 2} {
		t.Fatalf("TwoSum([3 2 4],6) = %v, want [1 2]", got)
	}
	if got := TwoSum([]int{3, 3}, 6); got != [2]int{0, 1} {
		t.Fatalf("TwoSum([3 3],6) = %v, want [0 1]", got)
	}
	if got := TwoSum([]int{1, 2, 3}, 99); got != [2]int{-1, -1} {
		t.Fatalf("TwoSum without pair = %v, want [-1 -1]", got)
	}
}
