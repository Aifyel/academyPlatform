package solution

import "testing"

func TestNormalizeLimitValidBoundaries(t *testing.T) {
 for _, tc := range []struct{ input, want int }{{0, 20}, {1, 1}, {19, 19}, {20, 20}, {99, 99}, {100, 100}} {
  got, err := NormalizeLimit(tc.input)
  if err != nil || got != tc.want {
   t.Errorf("NormalizeLimit(%d) = %d, %v; want %d, nil", tc.input, got, err, tc.want)
  }
 }
}

func TestNormalizeLimitInvalidBoundaries(t *testing.T) {
 maxInt := int(^uint(0) >> 1)
 minInt := -maxInt - 1
 for _, input := range []int{minInt, -100, -1, 101, 1000, maxInt} {
  got, err := NormalizeLimit(input)
  if got != 0 || err == nil { t.Errorf("NormalizeLimit(%d) = %d, %v; want 0 and error", input, got, err) }
 }
}
