package solution

import "testing"

func TestRenameUserNilAndEmpty(t *testing.T) {
    RenameUser(nil, "Grace")
    u := &User{Name: "Ada"}
    RenameUser(u, "")
    if u.Name != "Ada" {
        t.Errorf("empty rename changed name to %q", u.Name)
    }
}
