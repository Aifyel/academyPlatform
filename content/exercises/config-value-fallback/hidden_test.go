package solution

import "testing"

func TestConfigValueEdges(t *testing.T) {
    if got := ConfigValue(map[string]string{"PORT": ""}, "PORT", "8080"); got != "" {
        t.Errorf("present empty value became %q, want empty", got)
    }
    if got := ConfigValue(nil, "PORT", "8080"); got != "8080" {
        t.Errorf("nil map fallback = %q, want 8080", got)
    }
}
