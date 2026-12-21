package solution

import "testing"

func TestRuneCountExample(t *testing.T) {
    if got := RuneCount("язык"); got != 4 {
        t.Fatalf("RuneCount = %d, want 4", got)
    }
}
