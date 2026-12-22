package solution

import "testing"

func TestMinStackDuplicates(t *testing.T) {
	var s MinStack
	s.Push(2)
	s.Push(2)
	s.Pop()
	if got := s.GetMin(); got != 2 {
		t.Fatalf("GetMin with duplicate min = %d, want 2", got)
	}
	if got := s.Top(); got != 2 {
		t.Fatalf("Top = %d, want 2", got)
	}
	s.Pop()
	s.Push(5)
	if got := s.GetMin(); got != 5 {
		t.Fatalf("GetMin single = %d, want 5", got)
	}
}
