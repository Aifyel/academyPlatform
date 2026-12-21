package solution

import (
	"errors"
	"reflect"
	"strings"
	"testing"
)

func TestBuildNameQueryValidation(t *testing.T) {
	maxInt := int(^uint(0) >> 1)
	minInt := -maxInt - 1
	for _, sortBy := range []string{"", "NAME", "Name", "name DESC", "name; DROP TABLE users", " id", "id ", "email", "name,id"} {
		query, args, err := BuildNameQuery("Ada", sortBy, 10)
		if query != "" || args != nil || !errors.Is(err, ErrInvalidSort) {
			t.Errorf("sortBy=%q: query=%q, args=%#v, err=%v; want empty, nil, ErrInvalidSort", sortBy, query, args, err)
		}
	}
	for _, limit := range []int{0, -1, minInt} {
		query, args, err := BuildNameQuery("Ada", "id", limit)
		if query != "" || args != nil || !errors.Is(err, ErrInvalidLimit) {
			t.Errorf("limit=%d: query=%q, args=%#v, err=%v; want empty, nil, ErrInvalidLimit", limit, query, args, err)
		}
	}
	for _, limit := range []int{100, 101, maxInt} {
		_, args, err := BuildNameQuery("Ada", "name", limit)
		if err != nil || !reflect.DeepEqual(args, []any{"Ada", 100}) {
			t.Errorf("limit=%d: args=%#v, err=%v; want [Ada 100], nil", limit, args, err)
		}
	}
	// Sort is validated before limit.
	query, args, err := BuildNameQuery("Ada", "bogus", 0)
	if query != "" || args != nil || !errors.Is(err, ErrInvalidSort) {
		t.Errorf("both invalid: query=%q, args=%#v, err=%v; want empty, nil, ErrInvalidSort", query, args, err)
	}
}

func TestBuildNameQueryInjection(t *testing.T) {
	attacks := []string{
		"x' OR '1'='1",
		"'; DROP TABLE users; --",
		"Ada%' OR name LIKE '%",
		"юзер'; DELETE FROM users; --",
		"line\nbreak'; SELECT pg_sleep(0)",
		"",
		"  Ada  ",
	}
	for _, attack := range attacks {
		query, args, err := BuildNameQuery(attack, "name", 7)
		if err != nil {
			t.Errorf("name=%q: unexpected error %v", attack, err)
			continue
		}
		if attack != "" && strings.Contains(query, attack) {
			t.Errorf("name=%q reached SQL text: %q", attack, query)
		}
		if strings.Contains(query, "DROP") || strings.Contains(query, "DELETE") || strings.Contains(query, "'1'='1") {
			t.Errorf("name=%q leaked into SQL text: %q", attack, query)
		}
		if len(args) != 2 || args[0] != attack || args[1] != 7 {
			t.Errorf("name=%q: args=%#v; want [%q 7]", attack, args, attack)
		}
	}
}
