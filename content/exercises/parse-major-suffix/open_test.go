package solution

import "testing"

func TestParseMajorSuffixExample(t *testing.T) {
    got, ok := ParseMajorSuffix("github.com/example/app/v2")
    if !ok || got != 2 {
        t.Fatalf("ParseMajorSuffix = %d, %t; want 2, true", got, ok)
    }
}
