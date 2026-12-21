package solution

import (
    "reflect"
    "testing"
)

func TestPageSliceEdges(t *testing.T) {
    if got := PageSlice([]int{1}, 10, 5); got == nil || len(got) != 0 {
        t.Errorf("out of range = %v, want non-nil empty", got)
    }
    got := PageSlice([]int{1, 2}, 10, 0)
    if !reflect.DeepEqual(got, []int{1, 2}) {
        t.Errorf("clamped end = %v, want [1 2]", got)
    }
    if got := PageSlice([]int{1}, 0, 0); got == nil || len(got) != 0 {
        t.Errorf("zero limit = %v, want non-nil empty", got)
    }
}
