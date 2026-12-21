package solution

import (
    "testing"
    "time"
)

func TestValidSessionTokenEdges(t *testing.T) {
    now := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
    if ValidSessionToken("", now.Add(time.Hour), now) {
        t.Error("empty token accepted")
    }
    if ValidSessionToken("tok", now, now) {
        t.Error("expired-at-now token accepted")
    }
}
