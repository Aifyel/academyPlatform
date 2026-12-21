package solution

import "testing"

func TestServiceLogExample(t *testing.T) {
    s := Service{Logger: Logger{Prefix: "[app] "}}
    if got := ServiceLog(s, "started"); got != "[app] started" {
        t.Fatalf("ServiceLog = %q, want [app] started", got)
    }
}
