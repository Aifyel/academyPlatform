package solution

import "testing"

func TestParseMajorSuffixEdges(t *testing.T) {
    for _, path := range []string{"github.com/example/app", "github.com/example/app/v0", "github.com/example/app/vx", "v2"} {
        got, ok := ParseMajorSuffix(path)
        wantOK := path == "v2"
        if ok != wantOK || (wantOK && got != 2) || (!wantOK && got != 0) {
            t.Errorf("ParseMajorSuffix(%q) = %d, %t", path, got, ok)
        }
    }
}
