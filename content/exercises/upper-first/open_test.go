package solution

import "testing"

func TestUpperFirstExample(t *testing.T) {
    if got := UpperFirst("язык"); got != "Язык" {
        t.Fatalf("UpperFirst = %q, want Язык", got)
    }
}
