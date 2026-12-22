package solution

import "testing"

func TestPrefixSumEdges(t *testing.T) {
	check := func(input, want []int) {
		t.Helper()
		got := PrefixSum(input)
		if len(got) != len(want) {
			t.Fatalf("PrefixSum(%v): len = %d, want %d", input, len(got), len(want))
		}
		for i := range want {
			if got[i] != want[i] {
				t.Fatalf("PrefixSum(%v)[%d] = %d, want %d", input, i, got[i], want[i])
			}
		}
	}
	check([]int{5}, []int{5})
	check([]int{-1, 2, -3}, []int{-1, 1, -2})
	check([]int{}, []int{})
}
