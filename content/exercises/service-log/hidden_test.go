package solution

import "testing"

func TestServiceLogEmptyPrefix(t *testing.T) {
    s := Service{Logger: Logger{}}
    if got := ServiceLog(s, "x"); got != "x" {
        t.Errorf("ServiceLog = %q, want x", got)
    }
}
