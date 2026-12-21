package solution

import "testing"

type fakeNameFinder struct {
 name string
 err error
 calls int
 lastID int
}

func (f *fakeNameFinder) FindName(id int) (string, error) {
 f.calls++
 f.lastID = id
 return f.name, f.err
}

func TestLookupNameExamples(t *testing.T) {
 finder := &fakeNameFinder{name: "Ada"}
 got, err := LookupName(finder, 42)
 if err != nil || got != "Ada" { t.Fatalf("LookupName = %q, %v; want Ada, nil", got, err) }
 if finder.calls != 1 || finder.lastID != 42 { t.Errorf("calls = %d, id = %d; want 1, 42", finder.calls, finder.lastID) }
}
