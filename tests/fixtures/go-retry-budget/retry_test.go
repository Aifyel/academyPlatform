package retry

import (
 "context"
 "errors"
 "testing"
 "time"
)
func TestSuccessAndBudget(t *testing.T){
 temporary:=errors.New("temporary");calls:=0;policyCalls:=0
 err:=Do(context.Background(),[]time.Duration{0,0,0},func(context.Context)error{calls++;if calls<3{return temporary};return nil},func(err error)bool{policyCalls++;return errors.Is(err,temporary)})
 if err!=nil||calls!=3||policyCalls!=2{t.Fatalf("err=%v calls=%d policy=%d",err,calls,policyCalls)}
 calls=0;err=Do(context.Background(),nil,func(context.Context)error{calls++;return temporary},func(error)bool{t.Fatal("policy called without remaining attempts");return true})
 if !errors.Is(err,temporary)||calls!=1{t.Fatalf("err=%v calls=%d",err,calls)}
 calls=0;err=Do(context.Background(),[]time.Duration{0,0},func(context.Context)error{calls++;return temporary},func(error)bool{return true})
 if !errors.Is(err,temporary)||calls!=3{t.Fatalf("err=%v calls=%d",err,calls)}
}
func TestPermanentErrorAndInvalidConfig(t *testing.T){
 permanent:=errors.New("permanent");calls:=0;op:=func(context.Context)error{calls++;return permanent};policy:=func(error)bool{return false}
 if err:=Do(context.Background(),[]time.Duration{0,0},op,policy);!errors.Is(err,permanent)||calls!=1{t.Fatalf("err=%v calls=%d",err,calls)}
 calls=0
 for _,delays:=range [][]time.Duration{{-1},{time.Minute+1},make([]time.Duration,11)} {if !errors.Is(Do(context.Background(),delays,op,policy),ErrInvalidRetry){t.Fatalf("invalid %#v",delays)}}
 for _,err:=range []error{Do(nil,nil,op,policy),Do(context.Background(),nil,nil,policy),Do(context.Background(),nil,op,nil)} {if !errors.Is(err,ErrInvalidRetry){t.Fatalf("invalid: %v",err)}}
 if calls!=0{t.Fatalf("invalid configuration ran op %d times",calls)}
}
func TestCancellationAndSuccessRace(t *testing.T){
 temporary:=errors.New("temporary");ctx,cancel:=context.WithCancel(context.Background());cancel();calls:=0
 if err:=Do(ctx,nil,func(context.Context)error{calls++;return nil},func(error)bool{return true});!errors.Is(err,context.Canceled)||calls!=0{t.Fatalf("err=%v calls=%d",err,calls)}
 ctx,cancel=context.WithCancel(context.Background());calls=0
 err:=Do(ctx,[]time.Duration{time.Minute},func(context.Context)error{calls++;return temporary},func(error)bool{cancel();return true})
 if !errors.Is(err,context.Canceled)||calls!=1{t.Fatalf("err=%v calls=%d",err,calls)}
 ctx,cancel=context.WithCancel(context.Background());calls=0
 err=Do(ctx,[]time.Duration{0},func(context.Context)error{calls++;cancel();return nil},func(error)bool{return true})
 if err!=nil||calls!=1{t.Fatalf("success race: %v calls=%d",err,calls)}
}
