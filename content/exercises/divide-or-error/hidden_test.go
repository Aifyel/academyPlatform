package solution

import "testing"

func TestDivideByZero(t *testing.T) {
    got, err := Divide(10, 0)
    if got != 0 || err == nil {
        t.Errorf("Divide(10, 0) = %d, %v; want 0, error", got, err)
    }
    if got, err := Divide(-9, 2); err != nil || got != -4 {
        t.Errorf("Divide(-9, 2) = %d, %v; want -4, nil", got, err)
    }
}
