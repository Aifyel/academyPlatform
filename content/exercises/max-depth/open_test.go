package solution

import "testing"

func TestMaxDepthExample(t *testing.T) {
	root := &TreeNode{Val: 3,
		Left:  &TreeNode{Val: 9},
		Right: &TreeNode{Val: 20, Left: &TreeNode{Val: 15}, Right: &TreeNode{Val: 7}}}
	if got := MaxDepth(root); got != 3 {
		t.Fatalf("MaxDepth = %d, want 3", got)
	}
}
