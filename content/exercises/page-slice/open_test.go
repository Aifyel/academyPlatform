package solution

import (
    "reflect"
    "testing"
)

func TestPageSliceExample(t *testing.T) {
    got := PageSlice([]int{1, 2, 3, 4}, 2, 1)
    if !reflect.DeepEqual(got, []int{2, 3}) {
        t.Fatalf("PageSlice = %v, want [2 3]", got)
    }
}
