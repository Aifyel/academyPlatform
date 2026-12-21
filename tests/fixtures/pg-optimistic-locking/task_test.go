package taskedit

import (
 "context"
 "database/sql"
 "database/sql/driver"
 "errors"
 "io"
 "reflect"
 "strings"
 "testing"
)

type stubDriver struct { args []driver.NamedValue; query string; err error; empty bool }
func (d *stubDriver) Open(string)(driver.Conn,error){return &stubConn{d},nil}
type stubConn struct{d *stubDriver}
func (*stubConn) Prepare(string)(driver.Stmt,error){return nil,errors.New("unexpected prepare")}
func (*stubConn) Close() error{return nil}
func (*stubConn) Begin()(driver.Tx,error){return nil,errors.New("unexpected transaction")}
func (c *stubConn) QueryContext(ctx context.Context, query string, args []driver.NamedValue)(driver.Rows,error){
 c.d.query=query;c.d.args=args
 if err:=ctx.Err();err!=nil{return nil,err};if c.d.err!=nil{return nil,c.d.err}
 return &stubRows{empty:c.d.empty},nil
}
type stubRows struct{empty,done bool}
func (*stubRows) Columns()[]string{return []string{"id","title","version"}}
func (*stubRows) Close()error{return nil}
func (r *stubRows) Next(v []driver.Value)error{if r.empty||r.done{return io.EOF};r.done=true;v[0]=int64(7);v[1]="new";v[2]=int64(4);return nil}

func TestUpdateTitleArgumentsAndResult(t *testing.T){
 d:=&stubDriver{};db:=sql.OpenDB(stubConnector{d});defer db.Close()
 got,err:=UpdateTitle(context.Background(),db,42,7,3,"new");if err!=nil||got!=(Task{7,"new",4}){t.Fatalf("got %+v, %v",got,err)}
 values:=[]driver.Value{};for _,arg:=range d.args{values=append(values,arg.Value)}
 if !reflect.DeepEqual(values,[]driver.Value{"new",int64(42),int64(7),int64(3)}) {t.Fatalf("args %#v",values)}
 if !strings.Contains(d.query,"tenant_id = $2")||!strings.Contains(d.query,"version = $4"){t.Fatalf("missing conditions: %s",d.query)}
}
type stubConnector struct{d *stubDriver}
func (c stubConnector) Connect(context.Context)(driver.Conn,error){return c.d.Open("")}
func (c stubConnector) Driver()driver.Driver{return c.d}
func TestUpdateTitleNoRowsAndErrors(t *testing.T){
 d:=&stubDriver{empty:true};db:=sql.OpenDB(stubConnector{d});defer db.Close()
 if got,err:=UpdateTitle(context.Background(),db,1,2,3,"x");!errors.Is(err,ErrNotUpdated)||got!=(Task{}){t.Fatalf("not updated: %+v %v",got,err)}
 sentinel:=errors.New("database error");d.empty=false;d.err=sentinel
 if got,err:=UpdateTitle(context.Background(),db,1,2,3,"x");!errors.Is(err,sentinel)||got!=(Task{}){t.Fatalf("error: %+v %v",got,err)}
 ctx,cancel:=context.WithCancel(context.Background());cancel();d.err=nil
 if got,err:=UpdateTitle(ctx,db,1,2,3,"x");!errors.Is(err,context.Canceled)||got!=(Task{}){t.Fatalf("cancel: %+v %v",got,err)}
}
