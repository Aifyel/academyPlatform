package solution

import (
    "reflect"
    "testing"
)

func TestBuildUserQueryExample(t *testing.T) {
    query, args := BuildUserQuery(7)
    if query != "SELECT id, name FROM users WHERE id = $1" || !reflect.DeepEqual(args, []any{int64(7)}) {
        t.Fatalf("BuildUserQuery = %q, %v", query, args)
    }
}
