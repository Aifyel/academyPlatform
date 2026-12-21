package solution

import (
 "errors"
 "testing"
)

func TestAuditRecordValidation(t *testing.T) {
 var missing *AuditService
 if err := missing.Record("event"); err == nil { t.Error("nil service must return an error") }
 withoutSink := AuditService{Labeler: Labeler{Prefix: "x"}}
 if err := withoutSink.Record("event"); err == nil { t.Error("nil sink must return an error") }
 sink := &fakeSink{}
 service := AuditService{Labeler: Labeler{Prefix: "x"}, Sink: sink}
 if err := service.Record(""); err == nil { t.Error("empty event must return an error") }
 if sink.calls != 0 { t.Errorf("invalid event called sink %d times", sink.calls) }
}

func TestAuditRecordError(t *testing.T) {
 expected := errors.New("write failed")
 sink := &fakeSink{err: expected}
 service := AuditService{Labeler: Labeler{Prefix: "!"}, Sink: sink}
 if err := service.Record("go"); err != expected { t.Errorf("Record error = %v; want original %v", err, expected) }
 if sink.calls != 1 || sink.last != "!go" { t.Errorf("calls=%d, text=%q; want 1, !go", sink.calls, sink.last) }
}

func TestAuditRecordExactText(t *testing.T) {
 for _, tc := range []struct{ prefix, event string }{{"", "x"}, {"  ", " "}, {"событие: ", "ёж"}} {
  sink := &fakeSink{}
  service := AuditService{Labeler: Labeler{Prefix: tc.prefix}, Sink: sink}
  if err := service.Record(tc.event); err != nil { t.Errorf("Record(%q): %v", tc.event, err) }
  if sink.calls != 1 || sink.last != tc.prefix+tc.event { t.Errorf("calls=%d, text=%q; want 1, %q", sink.calls, sink.last, tc.prefix+tc.event) }
 }
}

func TestAuditPromotedMethod(t *testing.T) {
 var _ interface{ Label(string) string } = AuditService{}
 service := AuditService{Labeler: Labeler{Prefix: "log:"}}
 if got := service.Label("x"); got != "log:x" { t.Errorf("promoted Label = %q; want log:x", got) }
}
