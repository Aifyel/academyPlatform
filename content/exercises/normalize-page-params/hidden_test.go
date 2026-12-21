package solution

import "testing"

func TestNormalizePageParamsEdges(t *testing.T) {
    if limit, _, err := NormalizePageParams(500, 2); err != nil || limit != 100 {
        t.Errorf("large limit = %d, %v; want 100, nil", limit, err)
    }
    if _, _, err := NormalizePageParams(-1, 0); err == nil {
        t.Error("negative limit did not return error")
    }
    if _, _, err := NormalizePageParams(10, -1); err == nil {
        t.Error("negative offset did not return error")
    }
}
