package solution

import "testing"

func TestAppendNameDoesNotShare(t *testing.T) {
    base := make([]string, 1, 4)
    base[0] = "Ada"
    got := AppendName(base, "Grace")
    got[0] = "Changed"
    if base[0] != "Ada" {
        t.Errorf("original changed to %q", base[0])
    }
    if len(base) != 1 {
        t.Errorf("original length changed to %d", len(base))
    }
}
