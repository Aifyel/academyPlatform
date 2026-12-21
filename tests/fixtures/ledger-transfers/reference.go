package main

import (
 "errors"
 "math"
 "sync"
)

var (
 ErrInvalid=errors.New("invalid")
 ErrNotFound=errors.New("not found")
 ErrConflict=errors.New("conflict")
 ErrInsufficientFunds=errors.New("insufficient funds")
 ErrOverflow=errors.New("overflow")
)
type TransferReceipt struct {FromBalance int64; ToBalance int64}
type record struct{from,to string;amount int64;receipt TransferReceipt}
type Ledger struct{mu sync.Mutex;balances map[string]int64;records map[string]record}
func NewLedger()*Ledger{return &Ledger{balances:make(map[string]int64),records:make(map[string]record)}}
func validAccount(id string)bool{
 if len(id)<1||len(id)>32||id[0]<'a'||id[0]>'z'{return false}
 for i:=1;i<len(id);i++{c:=id[i];if !(c>='a'&&c<='z')&&!(c>='0'&&c<='9')&&c!='-'{return false}};return true
}
func validKey(key string)bool{
 if len(key)<1||len(key)>64{return false}
 for i:=0;i<len(key);i++{c:=key[i];if !(c>='a'&&c<='z')&&!(c>='A'&&c<='Z')&&!(c>='0'&&c<='9')&&c!='-'&&c!='_'{return false}};return true
}
func (l *Ledger)CreateAccount(id string,opening int64)error{
 if !validAccount(id)||opening<0{return ErrInvalid};l.mu.Lock();defer l.mu.Unlock()
 if _,ok:=l.balances[id];ok{return ErrConflict};l.balances[id]=opening;return nil
}
func (l *Ledger)Balance(id string)(int64,error){
 if !validAccount(id){return 0,ErrInvalid};l.mu.Lock();defer l.mu.Unlock()
 value,ok:=l.balances[id];if !ok{return 0,ErrNotFound};return value,nil
}
func (l *Ledger)Transfer(key,from,to string,amount int64)(TransferReceipt,error){
 if !validKey(key)||!validAccount(from)||!validAccount(to)||from==to||amount<=0{return TransferReceipt{},ErrInvalid}
 l.mu.Lock();defer l.mu.Unlock()
 if old,ok:=l.records[key];ok {if old.from!=from||old.to!=to||old.amount!=amount{return TransferReceipt{},ErrConflict};return old.receipt,nil}
 source,okSource:=l.balances[from];destination,okDestination:=l.balances[to]
 if !okSource||!okDestination{return TransferReceipt{},ErrNotFound}
 if source<amount{return TransferReceipt{},ErrInsufficientFunds}
 if destination>math.MaxInt64-amount{return TransferReceipt{},ErrOverflow}
 result:=TransferReceipt{FromBalance:source-amount,ToBalance:destination+amount}
 l.balances[from]=result.FromBalance;l.balances[to]=result.ToBalance
 l.records[key]=record{from:from,to:to,amount:amount,receipt:result};return result,nil
}
func main(){}
