package solution

import "testing"

func TestClampIntEdges(t *testing.T) {
    cases := []struct{v, min, max, want int}{{-1, 0, 10, 0}, {11, 0, 10, 10}, {0, 0, 10, 0}, {10, 0, 10, 10}, {5, 10, 0, 10}}
    for _, tc := range cases {
        if got := ClampInt(tc.v, tc.min, tc.max); got != tc.want {
            t.Errorf("ClampInt(%d,%d,%d) = %d, want %d", tc.v, tc.min, tc.max, got, tc.want)
        }
    }
}
