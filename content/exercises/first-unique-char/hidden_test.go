package solution

import "testing"

func TestFirstUniqueCharEdges(t *testing.T) {
	if got := FirstUniqueChar("loveleetcode"); got != 2 {
		t.Fatalf("FirstUniqueChar(loveleetcode) = %d, want 2", got)
	}
	if got := FirstUniqueChar("aabb"); got != -1 {
		t.Fatalf("FirstUniqueChar(aabb) = %d, want -1", got)
	}
	if got := FirstUniqueChar(""); got != -1 {
		t.Fatalf("FirstUniqueChar(empty) = %d, want -1", got)
	}
}
