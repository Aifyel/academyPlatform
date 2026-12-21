package solution

import (
    "context"
    "reflect"
    "testing"
)

func TestProcessWithContextExample(t *testing.T) {
    got, err := ProcessWithContext(context.Background(), []int{2, 5}, 2)
    if err != nil || !reflect.DeepEqual(got, []int{4, 25}) {
        t.Fatalf("ProcessWithContext = %v, %v; want [4 25], nil", got, err)
    }
}
