package solution

import "testing"

func TestSafeListSnapshotIndependent(t *testing.T) {
    var l SafeList
    snap := l.Snapshot()
    if snap == nil {
        t.Fatal("empty Snapshot must be non-nil")
    }
    l.Append("go")
    snap = l.Snapshot()
    snap[0] = "changed"
    if got := l.Snapshot(); got[0] != "go" {
        t.Errorf("snapshot mutation leaked into list: %v", got)
    }
    if l.Len() != 1 {
        t.Errorf("Len = %d, want 1", l.Len())
    }
}
