package solution

import "testing"

func TestValidModulePathEdges(t *testing.T) {
    for _, path := range []string{"", "localhost/app", "github.com//app", "github.com/../app", ".github.com/app", "github.com/app/", "github .com/app"} {
        if ValidModulePath(path) {
            t.Errorf("invalid path %q accepted", path)
        }
    }
}
