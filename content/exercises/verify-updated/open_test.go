package solution

import "testing"

func TestVerifyUpdatedExample(t *testing.T) {
    if err := VerifyUpdated(1); err != nil {
        t.Fatalf("VerifyUpdated(1) = %v, want nil", err)
    }
}
