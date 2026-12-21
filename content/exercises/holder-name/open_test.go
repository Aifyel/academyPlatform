package solution

import "testing"

func TestHolderNameExample(t *testing.T) {
    h := Holder{Person: &Person{Name: "Ada"}}
    if got := HolderName(h); got != "Ada" {
        t.Fatalf("HolderName = %q, want Ada", got)
    }
}
