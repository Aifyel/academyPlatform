package solution

import "testing"

func TestCanAccessOrgExample(t *testing.T) {
    if !CanAccessOrg("acme", "acme", "viewer") {
        t.Fatal("same organization was denied")
    }
}
