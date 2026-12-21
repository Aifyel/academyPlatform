package solution

import "testing"

func TestNormalizeWorkersEdges(t *testing.T) {
    for _, tc := range []struct{in, want int}{{0, 1}, {-3, 1}, {1, 1}, {8, 8}, {100, 8}} {
        if got := NormalizeWorkers(tc.in); got != tc.want {
            t.Errorf("NormalizeWorkers(%d) = %d, want %d", tc.in, got, tc.want)
        }
    }
}
