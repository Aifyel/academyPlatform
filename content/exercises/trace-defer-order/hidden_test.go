package solution

import (
    "reflect"
    "testing"
)

func TestTraceDeferOrderAppends(t *testing.T) {
    events := []string{"start"}
    TraceDeferOrder(&events)
    want := []string{"start", "body", "defer2", "defer1"}
    if !reflect.DeepEqual(events, want) {
        t.Fatalf("events = %v, want %v", events, want)
    }
}
