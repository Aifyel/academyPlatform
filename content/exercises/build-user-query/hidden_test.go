package solution

import (
    "strings"
    "testing"
)

func TestBuildUserQueryDoesNotInterpolate(t *testing.T) {
    query, _ := BuildUserQuery(12345)
    if strings.Contains(query, "12345") {
        t.Fatalf("query interpolates id: %q", query)
    }
}
