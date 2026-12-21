package solution

import "testing"

func TestNextIDEdges(t *testing.T) {
    for _, tc := range []struct{ in, want int }{{0, 1}, {-1, 0}, {999, 1000}} {
        if got := NextID(tc.in); got != tc.want {
            t.Errorf("NextID(%d) = %d, want %d", tc.in, got, tc.want)
        }
    }
}
