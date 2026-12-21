package solution

import "testing"

func TestContainsExample(t *testing.T) {
    if !Contains([]string{"go", "http"}, "http") {
        t.Fatal("Contains did not find http")
    }
}
