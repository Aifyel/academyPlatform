package solution

import "testing"

func TestDescribeValueExample(t *testing.T) {
    if got := DescribeValue("Go"); got != "string:Go" {
        t.Fatalf("DescribeValue(string) = %q, want string:Go", got)
    }
}
