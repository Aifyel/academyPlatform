package solution

import (
    "testing"
    "time"
)

func TestNormalizePoolEdges(t *testing.T) {
    _, idle, _, _ := NormalizePoolConfig(3, 99, time.Second)
    if idle != 3 {
        t.Errorf("idle was not clamped to open: %d", idle)
    }
    if _, _, _, err := NormalizePoolConfig(-1, 0, 0); err == nil {
        t.Error("negative maxOpen did not return error")
    }
    if _, _, _, err := NormalizePoolConfig(1, 0, -time.Second); err == nil {
        t.Error("negative lifetime did not return error")
    }
}
