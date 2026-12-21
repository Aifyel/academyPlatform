package solution

import (
    "testing"
    "time"
)

func TestParseTimeoutSecondsExample(t *testing.T) {
    got, err := ParseTimeoutSeconds("45")
    if err != nil || got != 45*time.Second {
        t.Fatalf("ParseTimeoutSeconds = %v, %v; want 45s, nil", got, err)
    }
}
