package solution

import "testing"

func TestReverseStringExample(t *testing.T) {
	if got := ReverseString("abc"); got != "cba" {
		t.Fatalf("ReverseString(abc) = %q, want cba", got)
	}
	if got := ReverseString(""); got != "" {
		t.Fatalf("ReverseString(empty) = %q, want empty", got)
	}
}
