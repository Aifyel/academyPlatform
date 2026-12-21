package solution

import (
    "testing"
    "time"
)

func TestValidSessionTokenExample(t *testing.T) {
    now := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
    if !ValidSessionToken("tok", now.Add(time.Hour), now) {
        t.Fatal("valid session was rejected")
    }
}
