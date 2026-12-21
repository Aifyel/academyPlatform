package solution

import "testing"

func TestEventCounterExamples(t *testing.T) {
 var counter EventCounter
 if got := counter.Count("login"); got != 0 { t.Fatalf("initial count = %d; want 0", got) }
 counter.Add("login")
 counter.Add("logout")
 counter.Add("login")
 if got := counter.Count("login"); got != 2 { t.Errorf("login = %d; want 2", got) }
 snapshot := counter.Snapshot()
 if snapshot["login"] != 2 || snapshot["logout"] != 1 { t.Errorf("snapshot = %v; want login=2, logout=1", snapshot) }
}
