package solution

import "testing"

func TestBinarySearchExample(t *testing.T) {
	if got := BinarySearch([]int{1, 3, 5, 7, 9}, 7); got != 3 {
		t.Fatalf("BinarySearch(7) = %d, want 3", got)
	}
	if got := BinarySearch([]int{1, 3, 5, 7, 9}, 2); got != -1 {
		t.Fatalf("BinarySearch(2) = %d, want -1", got)
	}
}
