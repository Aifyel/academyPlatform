package solution

import "testing"

func TestShouldRetryStatusEdges(t *testing.T) {
    if ShouldRetryStatus(400, 0) {
        t.Error("400 must not be retried by status rule")
    }
    if ShouldRetryStatus(503, 3) {
        t.Error("retry continued after budget")
    }
    if ShouldRetryStatus(600, 0) {
        t.Error("600 accepted as server status")
    }
}
