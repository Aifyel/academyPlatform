package solution

import "testing"

func TestCounterLimits(t *testing.T) {
 maxInt := int(^uint(0) >> 1)
 minInt := -maxInt - 1
 c := Counter{value: maxInt - 1}
 if err := c.Add(1); err != nil || c.Value() != maxInt { t.Fatalf("Add(1) = %d, %v; want max, nil", c.Value(), err) }
 if err := c.Add(0); err != nil || c.Value() != maxInt { t.Fatalf("Add(0) = %d, %v; want max, nil", c.Value(), err) }
 for _, delta := range []int{1, maxInt, -1, minInt} {
  if err := c.Add(delta); err == nil || c.Value() != maxInt { t.Errorf("Add(%d) = %d, %v; want unchanged max and error", delta, c.Value(), err) }
 }
 var fresh Counter
 if err := fresh.Add(maxInt); err != nil || fresh.Value() != maxInt { t.Errorf("Add(max) = %d, %v; want max, nil", fresh.Value(), err) }
}

func TestCounterNilAndCopy(t *testing.T) {
 var missing *Counter
 if err := missing.Add(1); err == nil { t.Error("Add on nil receiver must return an error") }
 c := Counter{value: 2}
 copyOfC := c
 if err := copyOfC.Add(1); err != nil { t.Fatal(err) }
 if c.Value() != 2 || copyOfC.Value() != 3 { t.Errorf("copy affected original: original=%d copy=%d", c.Value(), copyOfC.Value()) }
}

func TestCounterMethodSets(t *testing.T) {
 var _ interface{ Value() int } = Counter{}
 var _ interface{ Value() int; Add(int) error } = (*Counter)(nil)
}
