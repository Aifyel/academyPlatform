package solution

import "testing"

func TestCanWriteResourceEdges(t *testing.T) {
    if CanWriteResource("u1", "u1", "viewer") {
        t.Error("viewer owner was allowed to write")
    }
    if !CanWriteResource("u1", "u2", "admin") {
        t.Error("admin was denied")
    }
    if CanWriteResource("", "", "admin") {
        t.Error("empty identifiers were allowed")
    }
}
