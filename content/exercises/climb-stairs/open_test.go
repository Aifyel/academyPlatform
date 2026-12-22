package solution

import "testing"

func TestClimbStairsExample(t *testing.T) {
	if got := ClimbStairs(2); got != 2 {
		t.Fatalf("ClimbStairs(2) = %d, want 2", got)
	}
	if got := ClimbStairs(3); got != 3 {
		t.Fatalf("ClimbStairs(3) = %d, want 3", got)
	}
}
