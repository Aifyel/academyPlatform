package solution

import "testing"

func TestNormalizeLimitExamples(t *testing.T) {
 for _, tc := range []struct{ input, want int }{{0, 20}, {35, 35}} {
  got, err := NormalizeLimit(tc.input)
  if err != nil || got != tc.want {
   t.Errorf("NormalizeLimit(%d) = %d, %v; want %d, nil", tc.input, got, err, tc.want)
  }
 }
 got, err := NormalizeLimit(-1)
 if got != 0 || err == nil { t.Errorf("NormalizeLimit(-1) = %d, %v; want 0 and error", got, err) }
}
