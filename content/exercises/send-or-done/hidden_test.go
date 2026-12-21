package solution

import (
    "context"
    "testing"
)

func TestSendOrDoneCancelled(t *testing.T) {
    ctx, cancel := context.WithCancel(context.Background())
    cancel()
    ch := make(chan int)
    if SendOrDone(ctx, ch, 7) {
        t.Error("send to unbuffered channel succeeded after cancellation")
    }
}
