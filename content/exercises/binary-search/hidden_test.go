package solution

import "testing"

func TestBinarySearchEdges(t *testing.T) {
	if got := BinarySearch([]int{}, 1); got != -1 {
		t.Fatalf("empty = %d, want -1", got)
	}
	if got := BinarySearch([]int{4}, 4); got != 0 {
		t.Fatalf("single = %d, want 0", got)
	}
	if got := BinarySearch([]int{1, 2, 3, 4}, 1); got != 0 {
		t.Fatalf("first = %d, want 0", got)
	}
	if got := BinarySearch([]int{1, 2, 3, 4}, 4); got != 3 {
		t.Fatalf("last = %d, want 3", got)
	}
}
