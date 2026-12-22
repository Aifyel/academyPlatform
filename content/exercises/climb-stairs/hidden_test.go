package solution

import "testing"

func TestClimbStairsEdges(t *testing.T) {
	if got := ClimbStairs(0); got != 1 {
		t.Fatalf("ClimbStairs(0) = %d, want 1", got)
	}
	if got := ClimbStairs(1); got != 1 {
		t.Fatalf("ClimbStairs(1) = %d, want 1", got)
	}
	if got := ClimbStairs(5); got != 8 {
		t.Fatalf("ClimbStairs(5) = %d, want 8", got)
	}
	if got := ClimbStairs(10); got != 89 {
		t.Fatalf("ClimbStairs(10) = %d, want 89", got)
	}
}
