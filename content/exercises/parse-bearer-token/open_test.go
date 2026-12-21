package solution

import "testing"

func TestParseBearerExample(t *testing.T) {
    token, ok := ParseBearerToken("Bearer abc")
    if !ok || token != "abc" {
        t.Fatalf("ParseBearerToken = %q, %t; want abc, true", token, ok)
    }
}
