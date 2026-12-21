package solution

import "testing"

type fakeSink struct {
 calls int
 last string
 err error
}

func (s *fakeSink) Write(text string) error {
 s.calls++
 s.last = text
 return s.err
}

func TestAuditRecordExample(t *testing.T) {
 sink := &fakeSink{}
 service := AuditService{Labeler: Labeler{Prefix: "audit: "}, Sink: sink}
 if err := service.Record("login"); err != nil { t.Fatalf("Record: %v", err) }
 if sink.calls != 1 || sink.last != "audit: login" { t.Errorf("calls=%d, text=%q; want 1, audit: login", sink.calls, sink.last) }
}
