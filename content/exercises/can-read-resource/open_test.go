package solution

import "testing"

func TestCanReadResourceExample(t *testing.T) {
    if !CanReadResource("u1", "u1", "viewer") {
        t.Fatal("owner was denied")
    }
}
