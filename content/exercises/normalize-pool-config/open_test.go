package solution

import (
    "testing"
    "time"
)

func TestNormalizePoolExample(t *testing.T) {
    open, idle, life, err := NormalizePoolConfig(0, 0, 0)
    if err != nil || open != 10 || idle != 2 || life != 5*time.Minute {
        t.Fatalf("defaults = %d, %d, %v, %v", open, idle, life, err)
    }
}
