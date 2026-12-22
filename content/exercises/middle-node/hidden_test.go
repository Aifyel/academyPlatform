package solution

import "testing"

func TestMiddleNodeEdges(t *testing.T) {
	head := &ListNode{Val: 1, Next: &ListNode{Val: 2, Next: &ListNode{Val: 3, Next: &ListNode{Val: 4}}}}
	if got := MiddleNode(head); got == nil || got.Val != 3 {
		t.Fatalf("even middle = %v, want value 3", got)
	}
	single := &ListNode{Val: 9}
	if got := MiddleNode(single); got != single {
		t.Fatal("single node must return itself")
	}
	if got := MiddleNode(nil); got != nil {
		t.Fatal("nil must return nil")
	}
}
