package solution

import "testing"

func TestSumPositiveExample(t *testing.T) {
 if got := SumPositive([]int{-2, 0, 3, 5}); got != 8 { t.Fatalf("got %d, want 8", got) }
}
