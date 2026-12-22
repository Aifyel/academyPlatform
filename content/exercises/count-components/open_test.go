package solution

import "testing"

func TestCountComponentsExample(t *testing.T) {
	graph := map[int][]int{0: {1}, 1: {0}, 2: {}, 3: {4}, 4: {3}}
	if got := CountComponents(graph); got != 3 {
		t.Fatalf("CountComponents = %d, want 3", got)
	}
}
