package solution

import "testing"

func TestHolderNameNilEmbedded(t *testing.T) {
    if got := HolderName(Holder{}); got != "unknown" {
        t.Errorf("HolderName(nil embedded) = %q, want unknown", got)
    }
}
