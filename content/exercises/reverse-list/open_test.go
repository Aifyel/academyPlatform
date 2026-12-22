package solution

import "testing"

func TestReverseListExample(t *testing.T) {
	head := &ListNode{Val: 1, Next: &ListNode{Val: 2, Next: &ListNode{Val: 3}}}
	got := ReverseList(head)
	want := []int{3, 2, 1}
	for i, w := range want {
		if got == nil || got.Val != w {
			t.Fatalf("node %d mismatch, want %d", i, w)
		}
		got = got.Next
	}
	if got != nil {
		t.Fatal("list must end after 3 nodes")
	}
}
