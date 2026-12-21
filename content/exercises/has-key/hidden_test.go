package solution

import "testing"

func TestHasKeyMissing(t *testing.T) {
    if HasKey(map[string]int{"Ada": 1}, "Bob") {
        t.Error("missing key was reported present")
    }
    if HasKey(nil, "Ada") {
        t.Error("nil map key was reported present")
    }
}
