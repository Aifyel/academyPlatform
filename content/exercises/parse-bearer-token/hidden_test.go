package solution

import "testing"

func TestParseBearerEdges(t *testing.T) {
    for _, header := range []string{"", "Bearer", "Bearer ", "bearer abc", "Bearer a b", "Basic abc"} {
        if token, ok := ParseBearerToken(header); ok || token != "" {
            t.Errorf("ParseBearerToken(%q) = %q, %t; want empty, false", header, token, ok)
        }
    }
}
