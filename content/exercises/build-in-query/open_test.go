package solution

import (
    "reflect"
    "testing"
)

func TestBuildInQueryExample(t *testing.T) {
    query, args := BuildInQuery([]int64{1, 2})
    wantQuery := "SELECT id FROM users WHERE id IN ($1, $2)"
    if query != wantQuery || !reflect.DeepEqual(args, []any{int64(1), int64(2)}) {
        t.Fatalf("BuildInQuery = %q, %v", query, args)
    }
}
