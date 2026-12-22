package solution

import "testing"

func TestMiddleNodeExample(t *testing.T) {
	head := &ListNode{Val: 1, Next: &ListNode{Val: 2, Next: &ListNode{Val: 3, Next: &ListNode{Val: 4, Next: &ListNode{Val: 5}}}}}
	if got := MiddleNode(head); got == nil || got.Val != 3 {
		t.Fatalf("middle = %v, want value 3", got)
	}
}
