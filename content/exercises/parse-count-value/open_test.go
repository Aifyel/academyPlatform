package solution

import "testing"

func TestParseCountExample(t *testing.T) {
    got, err := ParseCount("42")
    if err != nil || got != 42 {
        t.Fatalf("ParseCount = %d, %v; want 42, nil", got, err)
    }
}
