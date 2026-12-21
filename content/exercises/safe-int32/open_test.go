package solution

import "testing"

func TestSafeInt32Example(t *testing.T) {
    got, ok := SafeInt32(123)
    if !ok || got != 123 {
        t.Fatalf("SafeInt32(123) = %d, %t; want 123, true", got, ok)
    }
}
