package solution

import "testing"

func TestIsExportedEdges(t *testing.T) {
    for _, name := range []string{"user", "_hidden", ""} {
        if IsExportedName(name) {
            t.Errorf("%q reported exported", name)
        }
    }
    if !IsExportedName("Язык") {
        t.Error("Cyrillic exported name was not recognized")
    }
}
