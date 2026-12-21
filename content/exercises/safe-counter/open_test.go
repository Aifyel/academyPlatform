package solution

import "testing"

func TestCounterExamples(t *testing.T) {
 var c Counter
 if c.Value() != 0 { t.Fatalf("zero counter = %d; want 0", c.Value()) }
 if err := c.Add(4); err != nil { t.Fatalf("Add(4): %v", err) }
 if err := c.Add(3); err != nil { t.Fatalf("Add(3): %v", err) }
 if c.Value() != 7 { t.Errorf("counter = %d; want 7", c.Value()) }
 if err := c.Add(-1); err == nil { t.Error("Add(-1) must return an error") }
 if c.Value() != 7 { t.Errorf("failed Add changed counter: %d", c.Value()) }
}
