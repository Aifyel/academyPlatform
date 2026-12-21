package solution

import "testing"

func TestRunWithCleanupNilCases(t *testing.T) {
    cleaned := false
    RunWithCleanup(nil, func() { cleaned = true })
    if !cleaned {
        t.Error("cleanup was not called for nil work")
    }
    worked := false
    RunWithCleanup(func() { worked = true }, nil)
    if !worked {
        t.Error("work was not called with nil cleanup")
    }
}
