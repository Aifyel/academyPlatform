package solution

import "testing"

func TestSafeInt32Edges(t *testing.T) {
    for _, tc := range []struct{v int64; want int32; ok bool}{{2147483647, 2147483647, true}, {-2147483648, -2147483648, true}, {2147483648, 0, false}, {-2147483649, 0, false}} {
        got, ok := SafeInt32(tc.v)
        if got != tc.want || ok != tc.ok {
            t.Errorf("SafeInt32(%d) = %d, %t; want %d, %t", tc.v, got, ok, tc.want, tc.ok)
        }
    }
}
