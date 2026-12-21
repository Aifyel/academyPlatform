package solution

import "testing"

func TestWrapCommitExample(t *testing.T) {
    if err := WrapCommitError(nil); err != nil {
        t.Fatalf("nil wrapped to %v", err)
    }
}
