package solution

import (
 "context"
 "reflect"
 "testing"
 "time"
)

func sendForCollect(t *testing.T, input chan<- int, value int) {
 t.Helper()
 select {
 case input <- value:
 case <-time.After(3 * time.Second):
  t.Fatal("CollectValues did not receive a value")
 }
}

func TestCollectValuesSignals(t *testing.T) {
 ctx, cancel := context.WithCancel(context.Background())
 defer cancel()
 input := make(chan int)
 result := runCollect(ctx, input)
 sendForCollect(t, input, 2)
 sendForCollect(t, input, -1)
 cancel()
 got := awaitCollect(t, result)
 if got.err != context.Canceled || !reflect.DeepEqual(got.values, []int{2, -1}) { t.Errorf("cancel = %v, %v; want [2 -1], context.Canceled", got.values, got.err) }
 close(input)
}

func TestCollectValuesBoundaries(t *testing.T) {
 input := make(chan int)
 close(input)
 got := awaitCollect(t, runCollect(context.Background(), input))
 if got.err != nil || got.values == nil || len(got.values) != 0 { t.Errorf("empty = %v, %v; want non-nil empty, nil", got.values, got.err) }
 ctx, cancel := context.WithDeadline(context.Background(), time.Unix(0, 0))
 defer cancel()
 got = awaitCollect(t, runCollect(ctx, nil))
 if got.err != context.DeadlineExceeded || got.values == nil || len(got.values) != 0 { t.Errorf("deadline = %v, %v; want non-nil empty, deadline error", got.values, got.err) }
}

func TestCollectValuesSimultaneous(t *testing.T) {
 ctx, cancel := context.WithCancel(context.Background())
 cancel()
 input := make(chan int, 2)
 input <- 4
 input <- 5
 close(input)
 got := awaitCollect(t, runCollect(ctx, input))
 if got.values == nil || len(got.values) > 2 { t.Fatalf("unexpected result: %v, %v", got.values, got.err) }
 expected := []int{4, 5}
 if !reflect.DeepEqual(got.values, expected[:len(got.values)]) { t.Errorf("not a received prefix: %v", got.values) }
 if got.err != context.Canceled && !(got.err == nil && len(got.values) == 2) { t.Errorf("simultaneous: %v, %v; want a prefix with cancellation or all values with nil", got.values, got.err) }
}
