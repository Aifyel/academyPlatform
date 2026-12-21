package solution

import (
 "reflect"
 "testing"
)

func TestCountNamesEdgeCases(t *testing.T) {
 cases := []struct { name string; input []string; want map[string]int }{
  {"nil", nil, map[string]int{}},
  {"empty", []string{}, map[string]int{}},
  {"only empty", []string{"", ""}, map[string]int{}},
  {"case and spaces", []string{"Go", "go", " go", "go ", " "}, map[string]int{"Go": 1, "go": 1, " go": 1, "go ": 1, " ": 1}},
  {"unicode", []string{"ёж", "ёж", "ёжик"}, map[string]int{"ёж": 2, "ёжик": 1}},
  {"duplicates", []string{"x", "x", "x", "y", "x"}, map[string]int{"x": 4, "y": 1}},
 }
 for _, tc := range cases { t.Run(tc.name, func(t *testing.T) {
  got := CountNames(tc.input)
  if got == nil || !reflect.DeepEqual(got, tc.want) { t.Errorf("CountNames(%q) = %v; want non-nil %v", tc.input, got, tc.want) }
 }) }
}

func TestCountNamesInputUnchanged(t *testing.T) {
 input := []string{"go", "", "Go", "go"}
 before := append([]string(nil), input...)
 CountNames(input)
 if !reflect.DeepEqual(input, before) { t.Errorf("input modified: got %q, want %q", input, before) }
}

func TestCountNamesIndependentResults(t *testing.T) {
 first := CountNames([]string{"go"})
 second := CountNames([]string{"go"})
 if first == nil || second == nil { t.Fatal("results must be non-nil") }
 first["go"] = 99
 if second["go"] != 1 { t.Errorf("results share state: %v", second) }
 empty := CountNames(nil)
 if empty == nil { t.Fatal("empty result must be non-nil") }
 empty["new"] = 1
 if _, ok := CountNames(nil)["new"]; ok { t.Error("empty result was shared") }
}
