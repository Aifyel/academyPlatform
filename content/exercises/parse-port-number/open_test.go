package solution

import "testing"

func TestParsePortExample(t *testing.T) {
    got, err := ParsePort("3000")
    if err != nil || got != 3000 {
        t.Fatalf("ParsePort = %d, %v; want 3000, nil", got, err)
    }
}
