package solution

import "testing"

func TestValidModulePathExample(t *testing.T) {
    if !ValidModulePath("github.com/example/app") {
        t.Fatal("normal module path rejected")
    }
}
