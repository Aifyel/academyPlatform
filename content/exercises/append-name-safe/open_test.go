package solution

import "testing"

func TestAppendNameExample(t *testing.T) {
    got := AppendName([]string{"Ada"}, "Grace")
    if len(got) != 2 || got[1] != "Grace" {
        t.Fatalf("AppendName = %v, want [Ada Grace]", got)
    }
}
