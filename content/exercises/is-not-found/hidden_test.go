package solution

import (
    "errors"
    "fmt"
    "testing"
)

func TestIsNotFoundEdges(t *testing.T) {
    if IsNotFound(nil) {
        t.Error("nil must not be not-found")
    }
    if IsNotFound(errors.New("other")) {
        t.Error("unrelated error must not be not-found")
    }
    double := fmt.Errorf("outer: %w", fmt.Errorf("inner: %w", ErrNotFound))
    if !IsNotFound(double) {
        t.Error("double wrapped ErrNotFound was not recognized")
    }
}
