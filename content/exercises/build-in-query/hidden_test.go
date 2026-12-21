package solution

import (
    "strings"
    "testing"
)

func TestBuildInQueryEmpty(t *testing.T) {
    query, args := BuildInQuery(nil)
    if query != "SELECT id FROM users WHERE 1 = 0" || args == nil || len(args) != 0 {
        t.Fatalf("empty BuildInQuery = %q, %v", query, args)
    }
    query, _ = BuildInQuery([]int64{999})
    if strings.Contains(query, "999") {
        t.Errorf("query interpolates id: %q", query)
    }
}
