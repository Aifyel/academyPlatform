package solution

import (
	"reflect"
	"testing"
)

func TestBuildNameQueryExamples(t *testing.T) {
	query, args, err := BuildNameQuery("Ada", "name", 10)
	wantQuery := "SELECT id, name FROM users WHERE name = $1 ORDER BY name ASC, id ASC LIMIT $2"
	if err != nil || query != wantQuery || !reflect.DeepEqual(args, []any{"Ada", 10}) {
		t.Fatalf("BuildNameQuery(Ada, name, 10) = %q, %#v, %v; want %q, [Ada 10], nil", query, args, err, wantQuery)
	}
	query, args, err = BuildNameQuery("Grace", "id", 5)
	wantQuery = "SELECT id, name FROM users WHERE name = $1 ORDER BY id ASC LIMIT $2"
	if err != nil || query != wantQuery || !reflect.DeepEqual(args, []any{"Grace", 5}) {
		t.Fatalf("BuildNameQuery(Grace, id, 5) = %q, %#v, %v; want %q, [Grace 5], nil", query, args, err, wantQuery)
	}
}
