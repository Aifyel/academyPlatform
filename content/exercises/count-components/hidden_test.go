package solution

import "testing"

func TestCountComponentsEdges(t *testing.T) {
	if got := CountComponents(map[int][]int{}); got != 0 {
		t.Fatalf("empty graph = %d, want 0", got)
	}
	if got := CountComponents(map[int][]int{5: {}}); got != 1 {
		t.Fatalf("single vertex = %d, want 1", got)
	}
	connected := map[int][]int{0: {1, 2}, 1: {0, 2}, 2: {0, 1}}
	if got := CountComponents(connected); got != 1 {
		t.Fatalf("connected = %d, want 1", got)
	}
	isolated := map[int][]int{0: {}, 1: {}, 2: {}}
	if got := CountComponents(isolated); got != 3 {
		t.Fatalf("isolated = %d, want 3", got)
	}
}
