package solution

import "testing"

func TestCloneUserExample(t *testing.T) {
    orig := User{Name: "Ada", Tags: []string{"go"}}
    clone := CloneUser(orig)
    clone.Tags[0] = "changed"
    if orig.Tags[0] != "go" {
        t.Fatalf("original tag changed to %q", orig.Tags[0])
    }
}
