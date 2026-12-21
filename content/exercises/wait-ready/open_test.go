package solution

import (
 "context"
 "testing"
 "time"
)

func awaitWaitReady(t *testing.T, result <-chan error) error {
 t.Helper()
 select {
 case err := <-result:
  return err
 case <-time.After(3 * time.Second):
  t.Fatal("WaitReady did not return after a signal")
  return nil
 }
}

func runWaitReady(ctx context.Context, ready <-chan struct{}) <-chan error {
 result := make(chan error, 1)
 go func() { result <- WaitReady(ctx, ready) }()
 return result
}

func TestWaitReadyExamples(t *testing.T) {
 ready := make(chan struct{})
 close(ready)
 if err := awaitWaitReady(t, runWaitReady(context.Background(), ready)); err != nil { t.Errorf("closed ready: %v; want nil", err) }
 ctx, cancel := context.WithCancel(context.Background())
 cancel()
 if err := awaitWaitReady(t, runWaitReady(ctx, nil)); err != context.Canceled { t.Errorf("canceled: %v; want context.Canceled", err) }
}
