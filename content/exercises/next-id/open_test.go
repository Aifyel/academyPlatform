package solution

import "testing"

func TestNextIDExample(t *testing.T) {
    if got := NextID(41); got != 42 {
        t.Fatalf("NextID(41) = %d, want 42", got)
    }
}
