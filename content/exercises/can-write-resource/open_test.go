package solution

import "testing"

func TestCanWriteResourceExample(t *testing.T) {
    if !CanWriteResource("u1", "u1", "editor") {
        t.Fatal("owner editor was denied")
    }
}
