package solution

import "testing"

func TestMaxDepthEdges(t *testing.T) {
	if got := MaxDepth(nil); got != 0 {
		t.Fatalf("nil depth = %d, want 0", got)
	}
	if got := MaxDepth(&TreeNode{Val: 1}); got != 1 {
		t.Fatalf("single depth = %d, want 1", got)
	}
	chain := &TreeNode{Val: 1, Right: &TreeNode{Val: 2, Right: &TreeNode{Val: 3, Right: &TreeNode{Val: 4}}}}
	if got := MaxDepth(chain); got != 4 {
		t.Fatalf("skewed depth = %d, want 4", got)
	}
}
