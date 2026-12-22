package solution

import "testing"

func TestFirstUniqueCharExample(t *testing.T) {
	if got := FirstUniqueChar("leetcode"); got != 0 {
		t.Fatalf("FirstUniqueChar(leetcode) = %d, want 0", got)
	}
}
