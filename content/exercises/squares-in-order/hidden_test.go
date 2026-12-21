package solution

import (
    "reflect"
    "testing"
)

func TestSquaresInOrderEmpty(t *testing.T) {
    got := SquaresInOrder(nil)
    if got == nil || !reflect.DeepEqual(got, []int{}) {
        t.Errorf("SquaresInOrder(nil) = %#v, want non-nil empty", got)
    }
}
