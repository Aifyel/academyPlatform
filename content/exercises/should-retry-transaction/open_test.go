package solution

import (
    "fmt"
    "testing"
)

func TestShouldRetryTxExample(t *testing.T) {
    err := fmt.Errorf("commit: %w", ErrDeadlock)
    if !ShouldRetryTx(err, 1) {
        t.Fatal("wrapped deadlock was not retryable")
    }
}
