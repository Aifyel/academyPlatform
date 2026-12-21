package solution

import "testing"

func TestFirstValueExample(t *testing.T) {
    ch := make(chan int, 1)
    ch <- 42
    value, ok := FirstValue(ch)
    if !ok || value != 42 {
        t.Fatalf("FirstValue = %d, %t; want 42, true", value, ok)
    }
}
