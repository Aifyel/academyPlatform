package solution

import "testing"

func TestValidUsernameEdges(t *testing.T) {
    for _, name := range []string{"", "ab", "1ada", "ada!", "a_"} {
        if ValidUsername(name) {
            t.Errorf("invalid username %q accepted", name)
        }
    }
    if ValidUsername("aaaaaaaaaaaaaaaaaaaaa") {
        t.Error("21-rune username accepted")
    }
}
