package solution

import "testing"

func TestNormalizePageParamsExample(t *testing.T) {
    limit, offset, err := NormalizePageParams(0, 0)
    if err != nil || limit != 20 || offset != 0 {
        t.Fatalf("NormalizePageParams(0,0) = %d, %d, %v", limit, offset, err)
    }
}
