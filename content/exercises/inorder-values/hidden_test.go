package solution

import "testing"

func TestInorderValuesEdges(t *testing.T) {
	if got := InorderValues(nil); len(got) != 0 {
		t.Fatalf("nil tree len = %d, want 0", len(got))
	}
	got := InorderValues(&TreeNode{Val: 7})
	if len(got) != 1 || got[0] != 7 {
		t.Fatalf("single = %v, want [7]", got)
	}
	root := &TreeNode{Val: 2, Left: &TreeNode{Val: 1}, Right: &TreeNode{Val: 3}}
	got = InorderValues(root)
	want := []int{1, 2, 3}
	if len(got) != len(want) || got[0] != 1 || got[1] != 2 || got[2] != 3 {
		t.Fatalf("balanced = %v, want [1 2 3]", got)
	}
}
