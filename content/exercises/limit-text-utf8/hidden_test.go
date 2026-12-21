package solution

import (
    "testing"
    "unicode/utf8"
)

func TestLimitTextEdges(t *testing.T) {
    if got := LimitText("язык", 3); !utf8.ValidString(got) || len(got) > 3 {
        t.Errorf("cyrillic limit = %q (%d bytes), must be valid and <=3", got, len(got))
    }
    if got := LimitText("abc", 0); got != "" {
        t.Errorf("zero limit = %q, want empty", got)
    }
    if got := LimitText("abc", 10); got != "abc" {
        t.Errorf("large limit = %q, want abc", got)
    }
}
