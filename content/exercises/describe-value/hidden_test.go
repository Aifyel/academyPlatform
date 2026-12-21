package solution

import "testing"

func TestDescribeValueTypes(t *testing.T) {
    cases := []struct{v any; want string}{{nil, "nil"}, {42, "int"}, {true, "bool"}, {3.5, "other"}, {[]int{1}, "other"}}
    for _, tc := range cases {
        if got := DescribeValue(tc.v); got != tc.want {
            t.Errorf("DescribeValue(%T) = %q, want %q", tc.v, got, tc.want)
        }
    }
}
