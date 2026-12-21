package store

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"io"
	"strings"
	"testing"
)

type fake struct {
	queries                    []string
	args                       [][]driver.NamedValue
	counts                     []int64
	rows                       [][]driver.Value
	rowErr, execErr, commitErr error
	committed, rolled          bool
}
type conn struct{ f *fake }
type tx struct{ f *fake }
type rows struct {
	f *fake
	i int
}
type drv struct{ f *fake }

func (d drv) Open(string) (driver.Conn, error)                               { return &conn{d.f}, nil }
func (c *conn) Prepare(string) (driver.Stmt, error)                          { return nil, errors.New("unexpected prepare") }
func (c *conn) Close() error                                                 { return nil }
func (c *conn) Begin() (driver.Tx, error)                                    { return &tx{c.f}, nil }
func (c *conn) BeginTx(context.Context, driver.TxOptions) (driver.Tx, error) { return &tx{c.f}, nil }
func (c *conn) ExecContext(_ context.Context, q string, a []driver.NamedValue) (driver.Result, error) {
	c.f.queries = append(c.f.queries, q)
	c.f.args = append(c.f.args, a)
	if c.f.execErr != nil {
		return nil, c.f.execErr
	}
	n := c.f.counts[0]
	c.f.counts = c.f.counts[1:]
	return driver.RowsAffected(n), nil
}
func (c *conn) QueryContext(_ context.Context, q string, a []driver.NamedValue) (driver.Rows, error) {
	c.f.queries = append(c.f.queries, q)
	c.f.args = append(c.f.args, a)
	return &rows{f: c.f}, nil
}
func (t *tx) Commit() error       { t.f.committed = true; return t.f.commitErr }
func (t *tx) Rollback() error     { t.f.rolled = true; return nil }
func (r *rows) Columns() []string { return []string{"id", "name"} }
func (r *rows) Close() error      { return nil }
func (r *rows) Next(dest []driver.Value) error {
	if r.i < len(r.f.rows) {
		copy(dest, r.f.rows[r.i])
		r.i++
		return nil
	}
	if r.f.rowErr != nil {
		return r.f.rowErr
	}
	return io.EOF
}
func dbFor(f *fake) *sql.DB { return sql.OpenDB(connector{f}) }

type connector struct{ f *fake }

func (c connector) Connect(context.Context) (driver.Conn, error) { return &conn{c.f}, nil }
func (c connector) Driver() driver.Driver                        { return drv{c.f} }
func TestReads(t *testing.T) {
	f := &fake{rows: [][]driver.Value{{int64(7), "Ada"}}}
	db := dbFor(f)
	defer db.Close()
	u, err := FindUser(context.Background(), db, 7)
	if err != nil || u.ID != 7 || u.Name != "Ada" {
		t.Fatalf("%+v %v", u, err)
	}
	if !strings.Contains(f.queries[0], "$1") || f.args[0][0].Value != int64(7) {
		t.Fatal(f.queries, f.args)
	}
	f.rows = nil
	_, err = FindUser(context.Background(), db, 8)
	if !errors.Is(err, sql.ErrNoRows) {
		t.Fatal(err)
	}
	f.rows = [][]driver.Value{{int64(1), "A"}, {int64(2), "B"}}
	users, err := ListUsers(context.Background(), db, 2)
	if err != nil || len(users) != 2 {
		t.Fatal(users, err)
	}
	marker := errors.New("iteration")
	f.rowErr = marker
	users, err = ListUsers(context.Background(), db, 2)
	if !errors.Is(err, marker) || users != nil {
		t.Fatal(users, err)
	}
	_, err = ListUsers(context.Background(), db, 101)
	if err == nil {
		t.Fatal("invalid limit")
	}
}
func TestTransfer(t *testing.T) {
	for _, tc := range []struct {
		name                 string
		counts               []int64
		commitErr, errorWant error
		committed, rolled    bool
	}{
		{"success", []int64{1, 1}, nil, nil, true, false},
		{"source", []int64{0}, nil, ErrSourceUnavailable, false, true},
		{"destination", []int64{1, 0}, nil, ErrDestinationMissing, false, true},
		{"commit error", []int64{1, 1}, errors.New("commit"), nil, true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := &fake{counts: tc.counts, commitErr: tc.commitErr}
			db := dbFor(f)
			defer db.Close()
			err := Transfer(context.Background(), db, 1, 2, 10)
			if tc.commitErr != nil {
				if !errors.Is(err, tc.commitErr) {
					t.Fatal(err)
				}
			} else if !errors.Is(err, tc.errorWant) {
				t.Fatal(err)
			}
			if f.committed != tc.committed || f.rolled != tc.rolled {
				t.Fatalf("commit=%v rollback=%v", f.committed, f.rolled)
			}
			if len(f.args) > 0 && (f.args[0][0].Value != int64(10) || f.args[0][1].Value != int64(1)) {
				t.Fatal(f.args)
			}
		})
	}
	f := &fake{}
	db := dbFor(f)
	defer db.Close()
	if !errors.Is(Transfer(context.Background(), db, 1, 1, 10), ErrInvalidTransfer) || len(f.queries) != 0 {
		t.Fatal("invalid transfer")
	}
}
