package solution

import (
 "context"
 "reflect"
 "testing"
 "time"
)

type collectResult struct {
 values []int
 err error
}

func runCollect(ctx context.Context, input <-chan int) <-chan collectResult {
 result := make(chan collectResult, 1)
 go func() { values, err := CollectValues(ctx, input); result <- collectResult{values, err} }()
 return result
}

func awaitCollect(t *testing.T, result <-chan collectResult) collectResult {
 t.Helper()
 select {
 case got := <-result:
  return got
 case <-time.After(3 * time.Second):
  t.Fatal("CollectValues did not return after a signal")
  return collectResult{}
 }
}

func TestCollectValuesExamples(t *testing.T) {
 input := make(chan int, 2)
 input <- 4
 input <- 0
 close(input)
 got := awaitCollect(t, runCollect(context.Background(), input))
 if got.err != nil || !reflect.DeepEqual(got.values, []int{4, 0}) { t.Errorf("CollectValues = %v, %v; want [4 0], nil", got.values, got.err) }
}
