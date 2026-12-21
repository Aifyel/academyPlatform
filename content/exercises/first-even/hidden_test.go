package solution

import "testing"

func TestFirstEvenEdges(t *testing.T) {
    if got, ok := FirstEven(nil); ok || got != 0 {
        t.Errorf("FirstEven(nil) = %d, %t; want 0, false", got, ok)
    }
    if got, ok := FirstEven([]int{1, -3}); ok || got != 0 {
        t.Errorf("FirstEven odd = %d, %t; want 0, false", got, ok)
    }
    if got, ok := FirstEven([]int{-4, 2}); !ok || got != -4 {
        t.Errorf("FirstEven negative even = %d, %t; want -4, true", got, ok)
    }
}
