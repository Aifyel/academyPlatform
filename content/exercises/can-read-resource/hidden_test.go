package solution

import "testing"

func TestCanReadResourceEdges(t *testing.T) {
    if !CanReadResource("u1", "u2", "admin") {
        t.Error("admin was denied")
    }
    if CanReadResource("u1", "u2", "viewer") {
        t.Error("other user was allowed")
    }
    if CanReadResource("", "", "admin") {
        t.Error("empty identifiers were allowed")
    }
}
