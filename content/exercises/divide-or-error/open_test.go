package solution

import "testing"

func TestDivideExample(t *testing.T) {
    got, err := Divide(10, 2)
    if err != nil || got != 5 {
        t.Fatalf("Divide(10, 2) = %d, %v; want 5, nil", got, err)
    }
}
