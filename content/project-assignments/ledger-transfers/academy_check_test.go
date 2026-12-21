package main

import (
 "errors"
 "fmt"
 "math"
 "strings"
 "sync"
 "testing"
)
func academyLedgerCreate(t *testing.T,l *Ledger,id string,balance int64){t.Helper();if err:=l.CreateAccount(id,balance);err!=nil{t.Fatalf("create %s: %v",id,err)}}
func academyLedgerBalance(t *testing.T,l *Ledger,id string,want int64){t.Helper();got,err:=l.Balance(id);if err!=nil||got!=want{t.Fatalf("balance %s: %d, %v; want %d",id,got,err,want)}}
func academyLedgerTransferError(t *testing.T,l *Ledger,key,from,to string,amount int64,want error){t.Helper();receipt,err:=l.Transfer(key,from,to,amount);if !errors.Is(err,want)||receipt!=(TransferReceipt{}){t.Fatalf("transfer %q %s->%s %d: %+v %v; want %v",key,from,to,amount,receipt,err,want)}}
func TestAcademyLedgerAccounts(t *testing.T){
 first,second:=NewLedger(),NewLedger();if first==nil||second==nil{t.Fatal("nil ledger")}
 academyLedgerCreate(t,first,"alpha",12);academyLedgerCreate(t,second,"alpha",8)
 if err:=first.CreateAccount("alpha",99);!errors.Is(err,ErrConflict){t.Fatalf("duplicate: %v",err)}
 academyLedgerBalance(t,first,"alpha",12);academyLedgerBalance(t,second,"alpha",8)
 if _,err:=first.Balance("missing");!errors.Is(err,ErrNotFound){t.Fatalf("missing: %v",err)}
 const n=40;results:=make(chan error,n);var wg sync.WaitGroup
 for i:=0;i<n;i++{wg.Add(1);go func(){defer wg.Done();results<-first.CreateAccount("race",7)}()};wg.Wait();close(results)
 successes:=0;for err:=range results{if err==nil{successes++}else if !errors.Is(err,ErrConflict){t.Fatalf("concurrent create: %v",err)}}
 if successes!=1{t.Fatalf("successful creates %d",successes)};academyLedgerBalance(t,first,"race",7)
}
func TestAcademyLedgerValidation(t *testing.T){
 l:=NewLedger();academyLedgerCreate(t,l,"a",10);academyLedgerCreate(t,l,"b",0)
 for _,id:=range []string{"","A","1a","-a","a_b","a b","a/../b","aé",strings.Repeat("a",33)}{
  if err:=l.CreateAccount(id,0);!errors.Is(err,ErrInvalid){t.Fatalf("create invalid %q: %v",id,err)}
  if _,err:=l.Balance(id);!errors.Is(err,ErrInvalid){t.Fatalf("balance invalid %q: %v",id,err)}
  academyLedgerTransferError(t,l,"key",id,"b",1,ErrInvalid)
  academyLedgerTransferError(t,l,"key","a",id,1,ErrInvalid)
 }
 if err:=l.CreateAccount("valid",-1);!errors.Is(err,ErrInvalid){t.Fatalf("negative: %v",err)}
 for _,key:=range []string{"","a b","é",strings.Repeat("a",65)}{academyLedgerTransferError(t,l,key,"a","b",1,ErrInvalid)}
 academyLedgerTransferError(t,l,"key","a","a",1,ErrInvalid)
 academyLedgerTransferError(t,l,"key","a","b",0,ErrInvalid)
 academyLedgerTransferError(t,l,"key","a","b",-1,ErrInvalid)
 academyLedgerCreate(t,l,strings.Repeat("z",32),0)
 receipt,err:=l.Transfer(strings.Repeat("K",64),"a",strings.Repeat("z",32),1);if err!=nil||receipt.FromBalance!=9||receipt.ToBalance!=1{t.Fatalf("boundary: %+v %v",receipt,err)}
}
func TestAcademyLedgerReplay(t *testing.T){
 l:=NewLedger();academyLedgerCreate(t,l,"a",100);academyLedgerCreate(t,l,"b",10);academyLedgerCreate(t,l,"c",0)
 first,err:=l.Transfer("same-key","a","b",30);if err!=nil||first.FromBalance!=70||first.ToBalance!=40{t.Fatalf("first: %+v %v",first,err)}
 if _,err=l.Transfer("second","b","c",5);err!=nil{t.Fatal(err)}
 again,err:=l.Transfer("same-key","a","b",30);if err!=nil||again!=first{t.Fatalf("replay: %+v %v",again,err)}
 academyLedgerBalance(t,l,"a",70);academyLedgerBalance(t,l,"b",35);academyLedgerBalance(t,l,"c",5)
 academyLedgerTransferError(t,l,"same-key","a","b",31,ErrConflict)
 academyLedgerTransferError(t,l,"same-key","a","missing",30,ErrConflict)
 academyLedgerTransferError(t,l,"same-key","a","a",30,ErrInvalid)
 academyLedgerBalance(t,l,"a",70);academyLedgerBalance(t,l,"b",35)
 other:=NewLedger();academyLedgerCreate(t,other,"a",5);academyLedgerCreate(t,other,"b",0)
 receipt,err:=other.Transfer("same-key","a","b",2);if err!=nil||receipt.FromBalance!=3||receipt.ToBalance!=2{t.Fatalf("independence: %+v %v",receipt,err)}
}
func TestAcademyLedgerErrorsAndAtomicity(t *testing.T){
 l:=NewLedger();academyLedgerCreate(t,l,"a",5);academyLedgerCreate(t,l,"full",math.MaxInt64);academyLedgerCreate(t,l,"b",0)
 academyLedgerTransferError(t,l,"missing","a","missing",1,ErrNotFound)
 academyLedgerTransferError(t,l,"low","a","full",6,ErrInsufficientFunds)
 academyLedgerTransferError(t,l,"overflow","a","full",1,ErrOverflow)
 academyLedgerBalance(t,l,"a",5);academyLedgerBalance(t,l,"full",math.MaxInt64);academyLedgerBalance(t,l,"b",0)
 // No failed operation reserves its key, including failure after both accounts exist.
 for _,key:=range []string{"missing","low","overflow"}{if _,err:=l.Transfer(key,"a","b",1);err!=nil{t.Fatalf("failed key %s retained: %v",key,err)}}
 academyLedgerBalance(t,l,"a",2);academyLedgerBalance(t,l,"b",3);academyLedgerBalance(t,l,"full",math.MaxInt64)
}
func TestAcademyLedgerConcurrentReplay(t *testing.T){
 l:=NewLedger();academyLedgerCreate(t,l,"a",10);academyLedgerCreate(t,l,"b",0)
 const n=64;type result struct{receipt TransferReceipt;err error};results:=make(chan result,n);start:=make(chan struct{});var wg sync.WaitGroup
 for i:=0;i<n;i++{wg.Add(1);go func(){defer wg.Done();<-start;r,e:=l.Transfer("request","a","b",7);results<-result{r,e}}()};close(start);wg.Wait();close(results)
 for result:=range results{if result.err!=nil||result.receipt.FromBalance!=3||result.receipt.ToBalance!=7{t.Fatalf("replay: %+v",result)}}
 academyLedgerBalance(t,l,"a",3);academyLedgerBalance(t,l,"b",7)
 other:=NewLedger();academyLedgerCreate(t,other,"a",20);academyLedgerCreate(t,other,"b",0)
 type outcome struct{amount int64;receipt TransferReceipt;err error};mixed:=make(chan outcome,n);start=make(chan struct{})
 for i:=0;i<n;i++{wg.Add(1);go func(i int){defer wg.Done();<-start;amount:=int64(3+i%2);r,e:=other.Transfer("shared","a","b",amount);mixed<-outcome{amount,r,e}}(i)}
 close(start);wg.Wait();close(mixed);var winner int64;var successes,conflicts int
 for r:=range mixed{if r.err==nil{if winner==0{winner=r.amount};if r.amount!=winner||r.receipt.FromBalance!=20-winner||r.receipt.ToBalance!=winner{t.Fatalf("mixed replay: %+v",r)};successes++}else if errors.Is(r.err,ErrConflict){conflicts++}else{t.Fatalf("mixed error: %v",r.err)}}
 if successes!=n/2||conflicts!=n/2{t.Fatalf("mixed successes=%d conflicts=%d",successes,conflicts)}
 academyLedgerBalance(t,other,"a",20-winner);academyLedgerBalance(t,other,"b",winner)
}
func TestAcademyLedgerConcurrentTransfers(t *testing.T){
 l:=NewLedger();academyLedgerCreate(t,l,"a",50);academyLedgerCreate(t,l,"b",0)
 const n=100;results:=make(chan error,n);start:=make(chan struct{});var wg sync.WaitGroup
 for i:=0;i<n;i++{wg.Add(1);go func(i int){defer wg.Done();<-start;_,err:=l.Transfer(fmt.Sprintf("key-%d",i),"a","b",1);results<-err}(i)}
 close(start);wg.Wait();close(results);successes,insufficient:=0,0
 for err:=range results{if err==nil{successes++}else if errors.Is(err,ErrInsufficientFunds){insufficient++}else{t.Fatalf("unexpected error: %v",err)}}
 if successes!=50||insufficient!=50{t.Fatalf("success=%d insufficient=%d",successes,insufficient)}
 academyLedgerBalance(t,l,"a",0);academyLedgerBalance(t,l,"b",50)
}
