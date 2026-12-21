package solution

import "testing"

func TestCloneUserNilTags(t *testing.T) {
    clone := CloneUser(User{Name: "Bob"})
    if clone.Tags != nil {
        t.Errorf("nil Tags became non-nil: %v", clone.Tags)
    }
}
