package main

import (
 "bytes"
 "encoding/json"
 "errors"
 "fmt"
 "io"
 "reflect"
 "strings"
 "testing"
)

type academyReportItem struct { Service string `json:"service"`; Total int `json:"total"`; Errors int `json:"errors"` }
func academyReport(t *testing.T, input string, want []academyReportItem) {
 t.Helper();var out bytes.Buffer
 if err:=Run(strings.NewReader(input),&out);err!=nil{t.Fatalf("Run: %v",err)}
 var raw map[string]json.RawMessage
 if err:=json.Unmarshal(out.Bytes(),&raw);err!=nil||len(raw)!=1{t.Fatalf("output %q: %v",out.String(),err)}
 var rows []map[string]json.RawMessage
 if err:=json.Unmarshal(raw["services"],&rows);err!=nil||rows==nil{t.Fatalf("services %s: %v",raw["services"],err)}
 for _,row:=range rows {if len(row)!=3||row["service"]==nil||row["total"]==nil||row["errors"]==nil {t.Fatalf("unexpected item %s",out.String())}}
 var got []academyReportItem
 if err:=json.Unmarshal(raw["services"],&got);err!=nil||!reflect.DeepEqual(got,want){t.Fatalf("got %#v want %#v: %v",got,want,err)}
}
func academyBad(t *testing.T, input string) {
 t.Helper();var out bytes.Buffer
 if err:=Run(strings.NewReader(input),&out);err==nil{t.Fatalf("accepted invalid input %q",input)}
 if out.Len()!=0 {t.Fatalf("wrote on invalid input: %q",out.String())}
}
func TestAcademyReportEmptyAndSorted(t *testing.T) {
 academyReport(t,"",[]academyReportItem{})
 academyReport(t,"{\"service\":\"worker\",\"status\":500}\r\n {\"service\":\"api\",\"status\":200} \n{\"service\":\"worker\",\"status\":599}\n{\"service\":\"api\",\"status\":404}",[]academyReportItem{{"api",2,0},{"worker",2,2}})
 academyReport(t,`{"service":"api-1","status":100}`+"\n"+`{"service":"api-1","status":499}`,[]academyReportItem{{"api-1",2,0}})
}
func TestAcademyReportInvalidInput(t *testing.T) {
 for _,input:=range []string{"\n", "{}", "null", "[]", `{"service":"api"}`,`{"status":200}`,`{"service":null,"status":200}`,`{"service":"api","status":null}`,`{"service":"api","status":200,"other":1}`,`{"Service":"api","status":200}`,`{"service":"","status":200}`,`{"service":"API","status":200}`,`{"service":"я","status":200}`,`{"service":"api","status":"200"}`,`{"service":"api","status":200.0}`,`{"service":"api","status":99}`,`{"service":"api","status":600}`,`{"service":"api","status":200} {}`,`{"service":"api","status":200}`+"\n\n"} {academyBad(t,input)}
 academyBad(t,`{"service":"api","status":200}`+"\n"+`{"service":"api","status":700}`)
}
func TestAcademyReportLimits(t *testing.T) {
 line:=`{"service":"api","status":200}`
 padded:=line+strings.Repeat(" ",4096-len(line))
 academyReport(t,padded+"\r\n",[]academyReportItem{{"api",1,0}})
 academyReport(t,padded,[]academyReportItem{{"api",1,0}})
 academyBad(t,padded+" \n")
 academyBad(t,padded+"\r")
 academyBad(t,`{"service":"`+strings.Repeat("a",33)+`","status":200}`)
 academyReport(t,strings.Repeat(line+"\n",10000),[]academyReportItem{{"api",10000,0}})
 academyBad(t,strings.Repeat(line+"\n",10001))
}
type academyFailReader struct{done bool}
func (r *academyFailReader) Read(p []byte)(int,error){if !r.done {r.done=true;return copy(p,`{"service":"api","status":200}`+"\n"),nil};return 0,errors.New("read error")}
type academyFailWriter struct{}
func (academyFailWriter) Write(p []byte)(int,error){return 0,errors.New("write error")}
type academyReadCloser struct{io.Reader; closed bool}
func (r *academyReadCloser) Close() error {r.closed=true;return nil}
type academyWriteCloser struct{bytes.Buffer; closed bool}
func (w *academyWriteCloser) Close() error {w.closed=true;return nil}
type academyShortWriter struct{}
func (academyShortWriter) Write(p []byte)(int,error){return len(p)/2,nil}
func TestAcademyReportIOErrors(t *testing.T){
 var out bytes.Buffer
 if err:=Run(&academyFailReader{},&out);err==nil||out.Len()!=0{t.Fatalf("read error=%v, output=%q",err,out.String())}
 if err:=Run(strings.NewReader(""),academyFailWriter{});err==nil{t.Fatal("write error ignored")}
 if err:=Run(strings.NewReader(""),academyShortWriter{});err==nil{t.Fatal("short write ignored")}
 reader:=&academyReadCloser{Reader:strings.NewReader(`{"service":"api","status":200}`)};writer:=&academyWriteCloser{}
 if err:=Run(reader,writer);err!=nil||reader.closed||writer.closed{t.Fatalf("streams closed or error: %v",err)}
}
func TestAcademyReportDuplicateKeys(t *testing.T){
 academyReport(t,`{"service":"old","service":"new","status":200,"status":500}`,[]academyReportItem{{"new",1,1}})
 academyBad(t,fmt.Sprintf(`{"service":"ok","service":null,"status":%d}`,200))
 // A bare CR at EOF is JSON whitespace; CRLF is a delimiter, not report data.
 academyReport(t,`{"service":"api","status":200}`+"\r",[]academyReportItem{{"api",1,0}})
}
var _ io.Reader = (*academyFailReader)(nil)
