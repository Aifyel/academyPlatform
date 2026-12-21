package solution

import (
    "testing"
    "time"
)

func TestValidateShutdownEdges(t *testing.T) {
    if err := ValidateShutdownTimeout(0); err == nil {
        t.Error("zero timeout accepted")
    }
    if err := ValidateShutdownTimeout(-time.Second); err == nil {
        t.Error("negative timeout accepted")
    }
}
