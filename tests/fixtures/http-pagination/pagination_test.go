package pagination

import (
    "net/url"
    "strings"
    "testing"
)

func TestParsePage(t *testing.T) {
 tests := []struct{ raw string; limit int; after int64; invalid bool }{
  {"",20,0,false}, {"limit=1&after=1",1,1,false}, {"after=9223372036854775807&limit=100",100,9223372036854775807,false},
  {"limit=0",0,0,true}, {"limit=101",0,0,true}, {"limit=",0,0,true}, {"after=0",0,0,true},
  {"after=-1",0,0,true}, {"after=9223372036854775808",0,0,true}, {"after=%2B1",0,0,true},
  {"limit=1&limit=2",0,0,true}, {"after=1&after=1",0,0,true}, {"other=1",0,0,true},
  {"limit=%zz",0,0,true}, {"limit=1;after=2",0,0,true}, {strings.Repeat("x",2049),0,0,true},
 }
 for _, tt := range tests { t.Run(tt.raw,func(t *testing.T){ p,err:=ParsePage(tt.raw);if (err!=nil)!=tt.invalid {t.Fatalf("error = %v",err)};if err==nil&&(p.Limit!=tt.limit||p.After!=tt.after){t.Fatalf("page = %+v",p)} }) }
 // Encoded parameter names and values are decoded by ParseQuery before validation.
 p,err:=ParsePage(url.Values{"limit":{"02"},"after":{"0003"}}.Encode());if err!=nil||p.Limit!=2||p.After!=3{t.Fatalf("decoded = %+v, %v",p,err)}
}
