package solution

import "testing"

func TestPrefixSumExample(t *testing.T) {
	got := PrefixSum([]int{1, 2, 3, 4})
	want := []int{1, 3, 6, 10}
	if len(got) != len(want) {
		t.Fatalf("len = %d, want %d", len(got), len(want))
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("got[%d] = %d, want %d", i, got[i], want[i])
		}
	}
}
