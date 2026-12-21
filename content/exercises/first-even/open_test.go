package solution

import "testing"

func TestFirstEvenExample(t *testing.T) {
    got, ok := FirstEven([]int{1, 3, 4, 6})
    if !ok || got != 4 {
        t.Fatalf("FirstEven = %d, %t; want 4, true", got, ok)
    }
}
