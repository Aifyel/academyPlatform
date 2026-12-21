package solution

import "testing"

func TestConfigValueExample(t *testing.T) {
    if got := ConfigValue(map[string]string{"PORT": "3000"}, "PORT", "8080"); got != "3000" {
        t.Fatalf("ConfigValue = %q, want 3000", got)
    }
}
