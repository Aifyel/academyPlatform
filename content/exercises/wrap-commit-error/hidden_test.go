package solution

import (
    "errors"
    "testing"
)

func TestWrapCommitIs(t *testing.T) {
    err := WrapCommitError(ErrCommit)
    if !errors.Is(err, ErrCommit) {
        t.Fatalf("wrapped error = %v, errors.Is failed", err)
    }
}
