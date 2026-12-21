package solution

import (
 "context"
 "errors"
 "testing"
 "time"
)

func TestWaitReadySignals(t *testing.T) {
 queued := make(chan struct{}, 1)
 queued <- struct{}{}
 if err := awaitWaitReady(t, runWaitReady(context.Background(), queued)); err != nil { t.Errorf("queued value: %v; want nil", err) }
 ctx, cancel := context.WithCancel(context.Background())
 defer cancel()
 ready := make(chan struct{})
 result := runWaitReady(ctx, ready)
 close(ready)
 if err := awaitWaitReady(t, result); err != nil { t.Errorf("ready: %v; want nil", err) }

 ctx2, cancel2 := context.WithCancel(context.Background())
 defer cancel2()
 result = runWaitReady(ctx2, nil)
 cancel2()
 if err := awaitWaitReady(t, result); err != context.Canceled { t.Errorf("cancel: %v; want context.Canceled", err) }
}

func TestWaitReadyDeadlineAndCause(t *testing.T) {
 ctx, cancel := context.WithDeadline(context.Background(), time.Unix(0, 0))
 defer cancel()
 if err := awaitWaitReady(t, runWaitReady(ctx, nil)); err != context.DeadlineExceeded { t.Errorf("deadline: %v; want context.DeadlineExceeded", err) }
 cause := errors.New("custom reason")
 ctx2, cancel2 := context.WithCancelCause(context.Background())
 cancel2(cause)
 if err := awaitWaitReady(t, runWaitReady(ctx2, nil)); err != context.Canceled { t.Errorf("cancel with cause: %v; want ctx.Err()", err) }
}

func TestWaitReadySimultaneous(t *testing.T) {
 ctx, cancel := context.WithCancel(context.Background())
 cancel()
 ready := make(chan struct{})
 close(ready)
 err := awaitWaitReady(t, runWaitReady(ctx, ready))
 if err != nil && err != context.Canceled { t.Errorf("simultaneous: %v; want nil or context.Canceled", err) }
}
