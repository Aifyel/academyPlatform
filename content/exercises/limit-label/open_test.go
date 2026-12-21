package solution

import "testing"

func TestLimitLabelExamples(t *testing.T) {
 for _, tc := range []struct { text string; limit int; want string }{
  {"Goёж", 3, "Goё"}, {"ёж", 5, "ёж"}, {"abc", 0, ""},
 } {
  got, err := LimitLabel(tc.text, tc.limit)
  if err != nil || got != tc.want { t.Errorf("LimitLabel(%q, %d) = %q, %v; want %q, nil", tc.text, tc.limit, got, err, tc.want) }
 }
}
