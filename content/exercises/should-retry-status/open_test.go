package solution

import "testing"

func TestShouldRetryStatusExample(t *testing.T) {
    if !ShouldRetryStatus(503, 0) {
        t.Fatal("503 on first attempt must be retryable")
    }
}
