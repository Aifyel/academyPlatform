package solution

import "testing"

func TestMaxOrderedTypes(t *testing.T) {
    if got := Max(2.5, 1.5); got != 2.5 {
        t.Errorf("float Max = %v, want 2.5", got)
    }
    if got := Max("b", "a"); got != "b" {
        t.Errorf("string Max = %q, want b", got)
    }
    if got := Max(3, 3); got != 3 {
        t.Errorf("equal Max = %d, want 3", got)
    }
}
