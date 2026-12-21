package solution

import "testing"

func TestLimitTextExample(t *testing.T) {
    if got := LimitText("hello world", 5); got != "hello" {
        t.Fatalf("LimitText = %q, want hello", got)
    }
}
