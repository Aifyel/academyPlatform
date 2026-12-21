package solution

import (
 "errors"
 "testing"
)

func TestLookupNameValidation(t *testing.T) {
 maxInt := int(^uint(0) >> 1)
 minInt := -maxInt - 1
 for _, id := range []int{0, -1, minInt} {
  finder := &fakeNameFinder{name: "should not be used"}
  got, err := LookupName(finder, id)
  if got != "" || err == nil || finder.calls != 0 { t.Errorf("LookupName(id=%d) = %q, %v, calls=%d; want empty, error, zero calls", id, got, err, finder.calls) }
 }
 got, err := LookupName(nil, 1)
 if got != "" || err == nil { t.Errorf("LookupName(nil, 1) = %q, %v; want empty, error", got, err) }
}

func TestLookupNameErrorPropagation(t *testing.T) {
 expected := errors.New("finder failed")
 finder := &fakeNameFinder{name: "ignored", err: expected}
 got, err := LookupName(finder, 7)
 if got != "" || err != expected { t.Errorf("LookupName = %q, %v; want empty and the original error", got, err) }
 if finder.calls != 1 || finder.lastID != 7 { t.Errorf("calls = %d, id = %d; want 1, 7", finder.calls, finder.lastID) }
}

func TestLookupNameExactResult(t *testing.T) {
 maxInt := int(^uint(0) >> 1)
 for _, name := range []string{"", "  Ada  ", "ёж"} {
  finder := &fakeNameFinder{name: name}
  got, err := LookupName(finder, maxInt)
  if err != nil || got != name { t.Errorf("LookupName name = %q, %v; want %q, nil", got, err, name) }
  if finder.calls != 1 || finder.lastID != maxInt { t.Errorf("calls = %d, id = %d; want 1, %d", finder.calls, finder.lastID, maxInt) }
 }
}
