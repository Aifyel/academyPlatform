package solution

import "testing"

func TestAddScoreExample(t *testing.T) {
    got := AddScore(nil, "Ada", 3)
    if got["Ada"] != 3 {
        t.Fatalf("AddScore(nil) = %v, want Ada=3", got)
    }
}
