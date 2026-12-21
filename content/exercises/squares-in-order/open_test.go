package solution

import (
    "reflect"
    "testing"
)

func TestSquaresInOrderExample(t *testing.T) {
    got := SquaresInOrder([]int{2, 3, 4})
    want := []int{4, 9, 16}
    if !reflect.DeepEqual(got, want) {
        t.Fatalf("SquaresInOrder = %v, want %v", got, want)
    }
}
