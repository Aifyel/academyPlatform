package solution

import "testing"

func TestCanAccessOrgEdges(t *testing.T) {
    if CanAccessOrg("acme", "globex", "viewer") {
        t.Error("foreign organization was allowed")
    }
    if !CanAccessOrg("acme", "globex", "admin") {
        t.Error("admin was denied")
    }
    if CanAccessOrg("", "", "viewer") {
        t.Error("empty organizations were treated as matching")
    }
}
