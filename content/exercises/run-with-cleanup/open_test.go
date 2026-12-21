package solution

import "testing"

func TestRunWithCleanupOrder(t *testing.T) {
    var events []string
    RunWithCleanup(func() { events = append(events, "work") }, func() { events = append(events, "cleanup") })
    if len(events) != 2 || events[0] != "work" || events[1] != "cleanup" {
        t.Fatalf("events = %v, want [work cleanup]", events)
    }
}
