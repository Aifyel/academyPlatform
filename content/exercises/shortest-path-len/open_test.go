package solution

import "testing"

func TestShortestPathLenExample(t *testing.T) {
	graph := map[int][]int{0: {1}, 1: {0, 2}, 2: {1, 3}, 3: {2}}
	if got := ShortestPathLen(graph, 0, 3); got != 3 {
		t.Fatalf("ShortestPathLen = %d, want 3", got)
	}
}
