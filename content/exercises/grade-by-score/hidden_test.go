package solution

import "testing"

func TestGradeByScoreEdges(t *testing.T) {
    for _, tc := range []struct{in int; want string}{{100, "A"}, {90, "A"}, {89, "B"}, {75, "B"}, {74, "C"}, {60, "C"}, {59, "F"}, {0, "F"}, {-1, "invalid"}, {101, "invalid"}} {
        if got := GradeByScore(tc.in); got != tc.want {
            t.Errorf("GradeByScore(%d) = %q, want %q", tc.in, got, tc.want)
        }
    }
}
