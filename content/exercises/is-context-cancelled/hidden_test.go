package solution

import (
    "context"
    "testing"
)

func TestIsCancelledActive(t *testing.T) {
    if IsCancelled(context.Background()) {
        t.Error("background context reported cancelled")
    }
}
