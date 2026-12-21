package solution

import "testing"

type fakeStore struct {
 name string
 err error
 calls int
 lastID int
}

func (s *fakeStore) FindName(id int) (string, error) {
 s.calls++
 s.lastID = id
 return s.name, s.err
}

func TestLoadNameExamples(t *testing.T) {
 store := &fakeStore{name: "Ada"}
 got, err := LoadName(store, 7)
 if err != nil || got != "Ada" { t.Fatalf("LoadName = %q, %v; want Ada, nil", got, err) }
 if store.calls != 1 || store.lastID != 7 { t.Errorf("calls=%d, id=%d; want 1, 7", store.calls, store.lastID) }
}
