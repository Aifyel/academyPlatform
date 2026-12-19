package solution

import (
 "reflect"
 "testing"
)

func TestSumPositiveEdges(t *testing.T) {
 cases := []struct{name string; nums []int; want int}{
  {"nil", nil, 0}, {"empty", []int{}, 0}, {"nonpositive", []int{-5, -1, 0}, 0},
  {"repeated", []int{2, 2, -4, 1}, 5}, {"single", []int{7}, 7},
 }
 for _, tc := range cases { t.Run(tc.name, func(t *testing.T) {
   if got := SumPositive(tc.nums); got != tc.want { t.Errorf("got %d, want %d", got, tc.want) }
 }) }
}
func TestSumPositiveDoesNotModifyInput(t *testing.T) {
 nums := []int{3, -1, 0, 4}
 before := append([]int(nil), nums...)
 SumPositive(nums)
 if !reflect.DeepEqual(nums, before) { t.Errorf("input slice was modified") }
}
