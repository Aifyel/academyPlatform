package solution

import (
    "strings"
    "testing"
)

func TestBuildLimitQueryDoesNotInterpolate(t *testing.T) {
    query, _ := BuildLimitQuery(12345, 6789)
    if strings.Contains(query, "12345") || strings.Contains(query, "6789") {
        t.Fatalf("query interpolates values: %q", query)
    }
}
