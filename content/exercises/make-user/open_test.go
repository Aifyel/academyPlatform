package solution

import "testing"

func TestMakeUserExample(t *testing.T) {
    u := MakeUser("Ada", 36)
    if u.Name != "Ada" || u.Age != 36 {
        t.Fatalf("MakeUser = %+v, want Ada/36", u)
    }
}
