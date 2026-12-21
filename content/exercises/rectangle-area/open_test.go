package solution

import "testing"

func TestRectangleAreaExample(t *testing.T) {
    if got := (Rectangle{Width: 3, Height: 4}).Area(); got != 12 {
        t.Fatalf("Area = %d, want 12", got)
    }
}
