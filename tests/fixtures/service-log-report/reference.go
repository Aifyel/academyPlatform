package main

import (
 "bufio"
 "bytes"
 "encoding/json"
 "errors"
 "fmt"
 "io"
 "os"
 "sort"
)

type entry struct { Service string `json:"service"`; Total int `json:"total"`; Errors int `json:"errors"` }
type report struct { Services []entry `json:"services"` }
var invalid = errors.New("invalid input")

func splitLines(data []byte, atEOF bool) (int, []byte, error) {
 if i:=bytes.IndexByte(data,'\n');i>=0 { end:=i;if end>0&&data[end-1]=='\r'{end--};return i+1,data[:end],nil }
 if atEOF && len(data)>0 {return len(data),data,nil};return 0,nil,nil
}

func Run(input io.Reader, output io.Writer) error {
 scanner := bufio.NewScanner(input)
 // Include room for CRLF and a sentinel byte beyond the maximum record.
 scanner.Buffer(make([]byte,4099),4099)
 scanner.Split(splitLines)
 totals:=make(map[string]entry)
 count:=0
 for scanner.Scan() {
  line:=scanner.Bytes(); count++
  if count>10000 || len(line)>4096 { return invalid }
  var fields map[string]json.RawMessage
  if json.Unmarshal(line,&fields)!=nil || len(fields)!=2 { return invalid }
  serviceJSON,okService:=fields["service"];statusJSON,okStatus:=fields["status"]
  var service *string;var status *int
  if !okService||!okStatus||json.Unmarshal(serviceJSON,&service)!=nil||json.Unmarshal(statusJSON,&status)!=nil||service==nil||status==nil||len(*service)<1||len(*service)>32||*status<100||*status>599 { return invalid }
  for _,ch:=range []byte(*service) { if !(ch>='a'&&ch<='z') && !(ch>='0'&&ch<='9') && ch!='-' { return invalid } }
  e:=totals[*service];e.Service=*service;e.Total++;if *status>=500 {e.Errors++};totals[*service]=e
 }
 if err:=scanner.Err();err!=nil{return err}
 result:=report{Services:make([]entry,0,len(totals))};for _,e:=range totals {result.Services=append(result.Services,e)}
 sort.Slice(result.Services,func(i,j int)bool{return result.Services[i].Service<result.Services[j].Service})
 var data bytes.Buffer;if err:=json.NewEncoder(&data).Encode(result);err!=nil{return err}
 n,err:=output.Write(data.Bytes());if err!=nil{return err};if n!=data.Len(){return io.ErrShortWrite};return nil
}
func main(){if err:=Run(os.Stdin,os.Stdout);err!=nil{fmt.Fprintln(os.Stderr,"invalid input or output error");os.Exit(1)}}
