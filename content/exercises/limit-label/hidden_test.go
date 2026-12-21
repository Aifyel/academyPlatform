package solution

import "testing"

func TestLimitLabelBoundaries(t *testing.T) {
 maxInt := int(^uint(0) >> 1)
 cases := []struct { name, text string; limit int; want string }{
  {"empty", "", 3, ""}, {"empty zero", "", 0, ""},
  {"one ascii", "abc", 1, "a"}, {"exact", "ёж", 2, "ёж"},
  {"emoji", "😀яx", 1, "😀"}, {"nul", "a\x00б", 2, "a\x00"},
  {"combining one", "e\u0301x", 1, "e"}, {"combining two", "e\u0301x", 2, "e\u0301"},
  {"replacement rune valid", "�x", 1, "�"}, {"large limit", "Goёж", maxInt, "Goёж"},
 }
 for _, tc := range cases { t.Run(tc.name, func(t *testing.T) {
  got, err := LimitLabel(tc.text, tc.limit)
  if err != nil || got != tc.want { t.Errorf("LimitLabel(%q, %d) = %q, %v; want %q, nil", tc.text, tc.limit, got, err, tc.want) }
 }) }
}

func TestLimitLabelInvalidInput(t *testing.T) {
 minInt := -int(^uint(0)>>1) - 1
 for _, tc := range []struct { text string; limit int }{
  {"ok", -1}, {"", minInt}, {string([]byte{0xff}), 2},
  {"ok" + string([]byte{0xff}), 1}, {string([]byte{0xc3}), 0},
 } {
  got, err := LimitLabel(tc.text, tc.limit)
  if got != "" || err == nil { t.Errorf("LimitLabel(%q, %d) = %q, %v; want empty and error", tc.text, tc.limit, got, err) }
 }
}
