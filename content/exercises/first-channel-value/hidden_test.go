package solution

import "testing"

func TestFirstValueClosedEmpty(t *testing.T) {
    ch := make(chan int)
    close(ch)
    value, ok := FirstValue(ch)
    if ok || value != 0 {
        t.Errorf("FirstValue closed = %d, %t; want 0, false", value, ok)
    }
}
