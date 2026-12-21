package solution

import (
    "context"
    "testing"
)

func TestSendOrDoneExample(t *testing.T) {
    ch := make(chan int, 1)
    if !SendOrDone(context.Background(), ch, 7) {
        t.Fatal("send was not accepted")
    }
    if got := <-ch; got != 7 {
        t.Fatalf("sent %d, want 7", got)
    }
}
