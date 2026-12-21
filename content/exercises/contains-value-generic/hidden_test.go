package solution

import "testing"

func TestContainsEdges(t *testing.T) {
    if Contains([]int(nil), 1) {
        t.Error("nil slice reported found")
    }
    if Contains([]int{1, 2}, 3) {
        t.Error("missing value reported found")
    }
}
