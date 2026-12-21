package solution

import "testing"

func TestSafeListExample(t *testing.T) {
    var l SafeList
    l.Append("go")
    if got := l.Snapshot(); len(got) != 1 || got[0] != "go" {
        t.Fatalf("Snapshot = %v, want [go]", got)
    }
}
