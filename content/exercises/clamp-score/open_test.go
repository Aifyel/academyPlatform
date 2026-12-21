package solution

import "testing"

func TestClampScoreExamples(t *testing.T) {
    if got := ClampScore(42); got != 42 {
        t.Fatalf("ClampScore(42) = %d, want 42", got)
    }
}
