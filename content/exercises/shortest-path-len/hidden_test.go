package solution

import "testing"

func TestShortestPathLenEdges(t *testing.T) {
	if got := ShortestPathLen(map[int][]int{0: {1}, 1: {0}}, 0, 0); got != 0 {
		t.Fatalf("same vertex = %d, want 0", got)
	}
	graph := map[int][]int{0: {1}, 1: {0}, 2: {}}
	if got := ShortestPathLen(graph, 0, 2); got != -1 {
		t.Fatalf("unreachable = %d, want -1", got)
	}
	diamond := map[int][]int{0: {1, 2}, 1: {0, 3}, 2: {0, 3}, 3: {1, 2}}
	if got := ShortestPathLen(diamond, 0, 3); got != 2 {
		t.Fatalf("diamond = %d, want 2", got)
	}
}
