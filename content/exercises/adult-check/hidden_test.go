package solution

import "testing"

func TestIsAdultBoundaries(t *testing.T) {
 for _, tc := range []struct{ age int; want bool }{{0, false}, {17, false}, {18, true}, {19, true}, {130, true}} {
  got, err := IsAdult(tc.age)
  if err != nil || got != tc.want { t.Errorf("IsAdult(%d) = %t, %v; want %t, nil", tc.age, got, err, tc.want) }
 }
}

func TestIsAdultInvalid(t *testing.T) {
 maxInt := int(^uint(0) >> 1)
 minInt := -maxInt - 1
 for _, age := range []int{-1, 131, minInt, maxInt} {
  got, err := IsAdult(age)
  if err == nil || got { t.Errorf("IsAdult(%d) = %t, %v; want false and non-nil error", age, got, err) }
 }
}
