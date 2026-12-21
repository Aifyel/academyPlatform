package solution

import (
    "testing"
    "time"
)

func TestValidateShutdownExample(t *testing.T) {
    if err := ValidateShutdownTimeout(5 * time.Second); err != nil {
        t.Fatalf("positive timeout rejected: %v", err)
    }
}
