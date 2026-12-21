package solution

import "testing"

func TestRectangleAreaEdges(t *testing.T) {
    if got := (Rectangle{}).Area(); got != 0 {
        t.Errorf("zero Area = %d, want 0", got)
    }
    if got := (Rectangle{Width: -2, Height: 3}).Area(); got != -6 {
        t.Errorf("negative Area = %d, want -6", got)
    }
}
