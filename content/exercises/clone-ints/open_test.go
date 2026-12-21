package solution

import (
 "reflect"
 "testing"
)

func TestCloneIntsExamples(t *testing.T) {
 input := []int{3, -1, 0}
 got := CloneInts(input)
 if !reflect.DeepEqual(got, input) { t.Fatalf("CloneInts(%v) = %v; want equal values", input, got) }
 got[0] = 9
 if input[0] != 3 { t.Error("changing result must not change input") }
}
