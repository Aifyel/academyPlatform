package solution

import "testing"

func TestGradeByScoreExamples(t *testing.T) {
    if got := GradeByScore(95); got != "A" {
        t.Fatalf("GradeByScore(95) = %q, want A", got)
    }
}
