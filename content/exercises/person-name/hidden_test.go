package solution

import "testing"

func TestPersonNameEmpty(t *testing.T) {
    var n Namer = Person{}
    if got := n.Name(); got != "" {
        t.Errorf("empty Name() = %q, want empty", got)
    }
}
