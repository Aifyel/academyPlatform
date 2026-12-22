package solution

import "testing"

func TestReverseListEdges(t *testing.T) {
	if got := ReverseList(nil); got != nil {
		t.Fatal("nil must stay nil")
	}
	single := &ListNode{Val: 7}
	got := ReverseList(single)
	if got == nil || got.Val != 7 || got.Next != nil {
		t.Fatalf("single node broken: %+v", got)
	}
	two := &ListNode{Val: 1, Next: &ListNode{Val: 2}}
	got = ReverseList(two)
	if got == nil || got.Val != 2 || got.Next == nil || got.Next.Val != 1 || got.Next.Next != nil {
		t.Fatal("two nodes must become 2->1")
	}
}
