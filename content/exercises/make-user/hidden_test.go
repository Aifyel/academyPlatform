package solution

import "testing"

func TestMakeUserNegativeAge(t *testing.T) {
    u := MakeUser("Bob", -5)
    if u.Age != 0 {
        t.Errorf("negative age stored as %d, want 0", u.Age)
    }
    if got := MakeUser("", 0); got.Name != "" || got.Age != 0 {
        t.Errorf("empty user = %+v, want zero fields", got)
    }
}
