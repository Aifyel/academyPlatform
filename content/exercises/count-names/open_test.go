package solution

import (
 "reflect"
 "testing"
)

func TestCountNamesExamples(t *testing.T) {
 got := CountNames([]string{"go", "sql", "go", ""})
 want := map[string]int{"go": 2, "sql": 1}
 if !reflect.DeepEqual(got, want) { t.Errorf("CountNames = %v; want %v", got, want) }
}
