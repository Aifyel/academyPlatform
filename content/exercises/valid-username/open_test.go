package solution

import "testing"

func TestValidUsernameExample(t *testing.T) {
    if !ValidUsername("ada_1") {
        t.Fatal("normal username rejected")
    }
}
