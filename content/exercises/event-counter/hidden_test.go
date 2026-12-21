package solution

import (
 "sync"
 "testing"
)

func TestEventCounterSnapshot(t *testing.T) {
 var counter EventCounter
 empty := counter.Snapshot()
 if empty == nil || len(empty) != 0 { t.Fatalf("initial snapshot = %v; want non-nil empty map", empty) }
 empty["injected"] = 99
 if counter.Count("injected") != 0 { t.Fatal("snapshot exposed internal state") }
 counter.Add("")
 counter.Add("go")
 first := counter.Snapshot()
 first["go"] = 99
 delete(first, "")
 if counter.Count("go") != 1 || counter.Count("") != 1 { t.Errorf("snapshot modification affected counter: %v", counter.Snapshot()) }
 counter.Add("go")
 if first["go"] != 99 { t.Errorf("counter modification affected snapshot: %v", first) }
 second := counter.Snapshot()
 if len(second) != 2 || second["go"] != 2 || second[""] != 1 { t.Errorf("snapshot = %v; want empty key=1, go=2", second) }
}

func TestEventCounterParallel(t *testing.T) {
 const writers = 8
 const readers = 4
 const iterations = 400
 var counter EventCounter
 var wg sync.WaitGroup
 start := make(chan struct{})
 wg.Add(writers + readers)
 for i := 0; i < writers; i++ {
  go func() {
   defer wg.Done()
   <-start
   for j := 0; j < iterations; j++ { counter.Add("go") }
  }()
 }
 for i := 0; i < readers; i++ {
  go func() {
   defer wg.Done()
   <-start
   for j := 0; j < iterations; j++ {
    _ = counter.Count("go")
    snapshot := counter.Snapshot()
    snapshot["local"] = j
   }
  }()
 }
 close(start)
 wg.Wait()
 if got := counter.Count("go"); got != writers*iterations { t.Errorf("count = %d; want %d", got, writers*iterations) }
 if got := counter.Count("local"); got != 0 { t.Errorf("snapshot modifications leaked: %d", got) }
}
