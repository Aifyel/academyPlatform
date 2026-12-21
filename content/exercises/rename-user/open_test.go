package solution

import "testing"

func TestRenameUserExample(t *testing.T) {
    u := &User{Name: "Ada"}
    RenameUser(u, "Grace")
    if u.Name != "Grace" {
        t.Fatalf("name = %q, want Grace", u.Name)
    }
}
