package solution

import "testing"

func TestIsExportedExample(t *testing.T) {
    if !IsExportedName("User") {
        t.Fatal("User reported unexported")
    }
}
