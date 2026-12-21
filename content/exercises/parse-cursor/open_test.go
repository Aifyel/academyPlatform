package solution

import "testing"

func TestParseCursorExample(t *testing.T) {
    got, err := ParseCursor("42")
    if err != nil || got != 42 {
        t.Fatalf("ParseCursor(42) = %d, %v; want 42, nil", got, err)
    }
}
