package solution

import (
    "reflect"
    "testing"
)

func TestBuildLimitQueryExample(t *testing.T) {
    query, args := BuildLimitQuery(20, 40)
    want := "SELECT id, name FROM users ORDER BY id LIMIT $1 OFFSET $2"
    if query != want || !reflect.DeepEqual(args, []any{20, 40}) {
        t.Fatalf("BuildLimitQuery = %q, %v", query, args)
    }
}
