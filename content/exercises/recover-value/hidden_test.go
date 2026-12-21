package solution

import "testing"

func TestRecoverValuePanic(t *testing.T) {
    value, ok := RecoverValue(func() int { panic("boom") })
    if ok || value != 0 {
        t.Errorf("RecoverValue panic = %d, %t; want 0, false", value, ok)
    }
}
