package solution

import "testing"

func TestTwoSumExample(t *testing.T) {
	got := TwoSum([]int{2, 7, 11, 15}, 9)
	if got != [2]int{0, 1} {
		t.Fatalf("TwoSum = %v, want [0 1]", got)
	}
}
