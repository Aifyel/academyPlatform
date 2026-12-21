package solution

import (
    "errors"
    "testing"
)

func TestVerifyUpdatedEdges(t *testing.T) {
    for _, rows := range []int64{0, 2, -1} {
        if err := VerifyUpdated(rows); !errors.Is(err, ErrNotUpdated) {
            t.Errorf("VerifyUpdated(%d) error = %v, want ErrNotUpdated", rows, err)
        }
    }
}
