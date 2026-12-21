package solution

import (
    "fmt"
    "testing"
)

func TestIsNotFoundExample(t *testing.T) {
    err := fmt.Errorf("load user: %w", ErrNotFound)
    if !IsNotFound(err) {
        t.Fatal("wrapped ErrNotFound was not recognized")
    }
}
