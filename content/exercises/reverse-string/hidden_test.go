package solution

import "testing"

func TestReverseStringUnicode(t *testing.T) {
	if got := ReverseString("привет"); got != "тевирп" {
		t.Fatalf("ReverseString(cyrillic) = %q, want тeветирп", got)
	}
	if got := ReverseString("a"); got != "a" {
		t.Fatalf("ReverseString(a) = %q, want a", got)
	}
	if got := ReverseString("abca"); got != "acba" {
		t.Fatalf("ReverseString(abca) = %q, want acba", got)
	}
}
