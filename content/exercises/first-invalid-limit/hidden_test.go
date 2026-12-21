package solution

import (
 "reflect"
 "testing"
)

func TestFirstInvalidLimitEdges(t *testing.T) {
 maxInt := int(^uint(0) >> 1)
 minInt := -maxInt - 1
 cases := []struct { name string; limits []int; want int }{
  {"nil", nil, -1}, {"empty", []int{}, -1},
  {"lower", []int{1}, -1}, {"upper", []int{100}, -1},
  {"zero", []int{0}, 0}, {"above", []int{101}, 0},
  {"negative", []int{-1}, 0}, {"min", []int{minInt}, 0}, {"max", []int{maxInt}, 0},
  {"last", []int{1, 50, 100, 101}, 3}, {"first of several", []int{101, 2, 0}, 0},
 }
 for _, tc := range cases { t.Run(tc.name, func(t *testing.T) {
  if got := FirstInvalidLimit(tc.limits); got != tc.want {
   t.Errorf("FirstInvalidLimit(%v) = %d; want %d", tc.limits, got, tc.want)
  }
 }) }
}

func TestFirstInvalidLimitInputUnchanged(t *testing.T) {
 for _, values := range [][]int{{1, 100, 3}, {7, 0, 101}} {
  before := append([]int(nil), values...)
  FirstInvalidLimit(values)
  if !reflect.DeepEqual(values, before) { t.Errorf("input modified: got %v, want %v", values, before) }
 }
}
