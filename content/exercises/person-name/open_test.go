package solution

import "testing"

func TestPersonNameExample(t *testing.T) {
    var n Namer = Person{First: "Ada"}
    if got := n.Name(); got != "Ada" {
        t.Fatalf("Name() = %q, want Ada", got)
    }
}
