package solution

import (
 "reflect"
 "testing"
)

func TestCloneIntsNilAndEmpty(t *testing.T) {
 if got := CloneInts(nil); got != nil { t.Errorf("CloneInts(nil) = %v; want nil", got) }
 input := make([]int, 0, 8)
 got := CloneInts(input)
 if got == nil || len(got) != 0 { t.Errorf("CloneInts(non-nil empty) = %v; want non-nil empty", got) }
 got = append(got, 9)
 input = append(input, 7)
 if got[0] != 9 || input[0] != 7 { t.Errorf("empty slices share storage: input=%v copy=%v", input, got) }
}

func TestCloneIntsIndependence(t *testing.T) {
 input := make([]int, 3, 8)
 copy(input, []int{1, 2, 3})
 got := CloneInts(input)
 if !reflect.DeepEqual(got, input) { t.Fatalf("CloneInts(%v) = %v; want equal values", input, got) }
 input[0] = 10
 if got[0] != 1 { t.Errorf("input change affected copy: %v", got) }
 got[1] = 20
 if input[1] != 2 { t.Errorf("copy change affected input: %v", input) }
 got = append(got, 99)
 input = append(input, 77)
 if got[3] != 99 || input[3] != 77 { t.Errorf("append shared storage: input=%v copy=%v", input, got) }
}
