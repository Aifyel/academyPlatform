package solution

import "testing"

func TestRecoverValueExample(t *testing.T) {
    value, ok := RecoverValue(func() int { return 42 })
    if !ok || value != 42 {
        t.Fatalf("RecoverValue = %d, %t; want 42, true", value, ok)
    }
}
