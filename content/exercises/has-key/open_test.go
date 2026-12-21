package solution

import "testing"

func TestHasKeyExample(t *testing.T) {
    if !HasKey(map[string]int{"Ada": 0}, "Ada") {
        t.Fatal("present zero-valued key was reported missing")
    }
}
