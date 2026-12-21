package solution

import (
    "reflect"
    "testing"
)

func TestTraceDeferOrderExample(t *testing.T) {
    var events []string
    TraceDeferOrder(&events)
    want := []string{"body", "defer2", "defer1"}
    if !reflect.DeepEqual(events, want) {
        t.Fatalf("events = %v, want %v", events, want)
    }
}
