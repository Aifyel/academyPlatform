package generics

import (
	"reflect"
	"strconv"
	"testing"
)

type Priority int32

func TestMapOrderingAndInput(t *testing.T) {
	input := []int{4, -2, 9}
	var seen []int
	got := Map(input, func(n int) string { seen = append(seen, n); return strconv.Itoa(n) })
	if !reflect.DeepEqual(got, []string{"4", "-2", "9"}) || !reflect.DeepEqual(seen, input) {
		t.Fatalf("got %v, seen %v", got, seen)
	}
	if !reflect.DeepEqual(input, []int{4, -2, 9}) {
		t.Fatalf("input changed: %v", input)
	}
}
func TestMapNilAndEmpty(t *testing.T) {
	transform := func(n int) int { t.Fatal("unexpected call"); return n }
	if got := Map([]int(nil), transform); got != nil {
		t.Fatalf("expected nil, got %v", got)
	}
	if got := Map([]int{}, transform); got == nil || len(got) != 0 {
		t.Fatalf("expected non-nil empty, got %#v", got)
	}
}
func TestMinTypesAndEmpty(t *testing.T) {
	values := []Priority{4, -3, 2, -3}
	min, ok := Min(values)
	if !ok || min != Priority(-3) {
		t.Fatalf("got %v %v", min, ok)
	}
	if !reflect.DeepEqual(values, []Priority{4, -3, 2, -3}) {
		t.Fatalf("input changed: %v", values)
	}
	zero, ok := Min([]int64{})
	if ok || zero != 0 {
		t.Fatalf("empty: %v %v", zero, ok)
	}
	single, ok := Min([]int{7})
	if !ok || single != 7 {
		t.Fatalf("single: %v %v", single, ok)
	}
}

func TestComparableWithInterfaceCanPanic(t *testing.T) {
	addKey := func(v any) {
		addComparable(v)
	}
	defer func() {
		if recover() == nil {
			t.Fatal("expected panic for a slice dynamic value")
		}
	}()
	addKey([]int{1})
}

func addComparable[T comparable](value T) {
	entries := make(map[T]bool)
	entries[value] = true
}
