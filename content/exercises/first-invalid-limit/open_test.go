package solution

import "testing"

func TestFirstInvalidLimitExamples(t *testing.T) {
 for _, tc := range []struct { limits []int; want int }{
  {[]int{5, 0, 120}, 1},
  {[]int{1, 50, 100}, -1},
 } {
  if got := FirstInvalidLimit(tc.limits); got != tc.want {
   t.Errorf("FirstInvalidLimit(%v) = %d; want %d", tc.limits, got, tc.want)
  }
 }
}
