package solution

import "testing"

func TestAddScoreExisting(t *testing.T) {
    got := AddScore(map[string]int{"Ada": 2}, "Ada", 5)
    if got["Ada"] != 7 {
        t.Errorf("AddScore existing = %d, want 7", got["Ada"])
    }
    got = AddScore(got, "Bob", -1)
    if got["Bob"] != -1 {
        t.Errorf("AddScore new negative = %d, want -1", got["Bob"])
    }
}
