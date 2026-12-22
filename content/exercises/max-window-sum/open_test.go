package solution

import "testing"

func TestMaxWindowSumExample(t *testing.T) {
	if got := MaxWindowSum([]int{1, 4, 2, 10, 2, 3, 1}, 3); got != 16 {
		t.Fatalf("MaxWindowSum = %d, want 16", got)
	}
}
