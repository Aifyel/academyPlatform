package solution

import "testing"

func TestMaxSubArrayExample(t *testing.T) {
	if got := MaxSubArray([]int{-2, 1, -3, 4, -1, 2, 1, -5, 4}); got != 6 {
		t.Fatalf("MaxSubArray = %d, want 6", got)
	}
}
