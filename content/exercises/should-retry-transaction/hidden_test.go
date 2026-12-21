package solution

import (
    "errors"
    "testing"
)

func TestShouldRetryTxEdges(t *testing.T) {
    if ShouldRetryTx(ErrDeadlock, 3) {
        t.Error("deadlock retried after budget exhausted")
    }
    if ShouldRetryTx(errors.New("other"), 0) {
        t.Error("unrelated error marked retryable")
    }
    if ShouldRetryTx(nil, 0) {
        t.Error("nil error marked retryable")
    }
}
