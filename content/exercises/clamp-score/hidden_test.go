package solution

import "testing"

func TestClampScoreEdges(t *testing.T) {
    for _, tc := range []struct{ in, want int }{{-10, 0}, {0, 0}, {100, 100}, {101, 100}, {55, 55}} {
        if got := ClampScore(tc.in); got != tc.want {
            t.Errorf("ClampScore(%d) = %d, want %d", tc.in, got, tc.want)
        }
    }
}
