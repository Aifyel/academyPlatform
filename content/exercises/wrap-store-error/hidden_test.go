package solution

import (
 "errors"
 "testing"
)

type storeProblem struct{ operation string }
func (e *storeProblem) Error() string { return "store operation failed: " + e.operation }

func TestLoadNameValidation(t *testing.T) {
 maxInt := int(^uint(0) >> 1)
 minInt := -maxInt - 1
 for _, id := range []int{0, -1, minInt} {
  store := &fakeStore{}
  got, err := LoadName(store, id)
  if got != "" || !errors.Is(err, ErrInvalidID) || store.calls != 0 { t.Errorf("id=%d: name=%q, err=%v, calls=%d; want empty, invalid ID, 0", id, got, err, store.calls) }
 }
 got, err := LoadName(nil, 1)
 if got != "" || !errors.Is(err, ErrMissingStore) { t.Errorf("nil store: name=%q, err=%v; want empty, missing store", got, err) }
 got, err = LoadName(nil, 0)
 if got != "" || !errors.Is(err, ErrInvalidID) { t.Errorf("nil store and invalid ID: name=%q, err=%v; want invalid ID first", got, err) }
}

func TestLoadNameWrappedError(t *testing.T) {
 original := &storeProblem{operation: "read"}
 store := &fakeStore{name: "discard", err: original}
 got, err := LoadName(store, 3)
 var detail *storeProblem
 if got != "" || err == nil || err == original || errors.Unwrap(err) == nil || !errors.Is(err, original) || !errors.As(err, &detail) || detail != original {
  t.Errorf("name=%q, err=%v, detail=%v; want empty and wrapped original", got, err, detail)
 }
 if store.calls != 1 || store.lastID != 3 { t.Errorf("calls=%d, id=%d; want 1, 3", store.calls, store.lastID) }
}

func TestLoadNameExactResult(t *testing.T) {
 maxInt := int(^uint(0) >> 1)
 for _, name := range []string{"", "  Ada  ", "ёж"} {
  store := &fakeStore{name: name}
  got, err := LoadName(store, maxInt)
  if got != name || err != nil || store.calls != 1 || store.lastID != maxInt { t.Errorf("name=%q, err=%v, calls=%d, id=%d; want %q, nil, 1, %d", got, err, store.calls, store.lastID, name, maxInt) }
 }
}
