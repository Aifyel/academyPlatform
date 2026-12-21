package solution

import "testing"

func TestNormalizeWorkersExample(t *testing.T) {
    if got := NormalizeWorkers(4); got != 4 {
        t.Fatalf("NormalizeWorkers(4) = %d, want 4", got)
    }
}
