package solution

import "testing"

func TestMergeSortedEdges(t *testing.T) {
	check := func(a, b, want []int) {
		t.Helper()
		got := MergeSorted(a, b)
		if len(got) != len(want) {
			t.Fatalf("MergeSorted(%v,%v): len = %d, want %d", a, b, len(got), len(want))
		}
		for i := range want {
			if got[i] != want[i] {
				t.Fatalf("MergeSorted(%v,%v)[%d] = %d, want %d", a, b, i, got[i], want[i])
			}
		}
	}
	check([]int{}, []int{1, 2}, []int{1, 2})
	check([]int{2}, []int{}, []int{2})
	check([]int{1, 1}, []int{1}, []int{1, 1, 1})
	check([]int{}, []int{}, []int{})
}
