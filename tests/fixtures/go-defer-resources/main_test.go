package main

import (
	"errors"
	"io"
	"strings"
	"testing"
)

type reader struct {
	io.Reader
	closeErr error
	closes   int
}

func (r *reader) Close() error { r.closes++; return r.closeErr }

type errorReader struct{ err error }

func (r errorReader) Read([]byte) (int, error) { return 0, r.err }
func TestReadLimited(t *testing.T) {
	for _, tc := range []struct {
		name, text     string
		max            int64
		valid, wantErr bool
	}{
		{"exact", "abc", 3, true, false}, {"exceeded", "abcd", 3, true, true}, {"empty", "", 1, true, false},
		{"zero", "abc", 0, false, true}, {"huge", "abc", 1<<20 + 1, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := &reader{Reader: strings.NewReader(tc.text)}
			data, err := ReadLimited(r, tc.max)
			if (err != nil) != tc.wantErr {
				t.Fatal(data, err)
			}
			if !tc.wantErr && string(data) != tc.text {
				t.Fatal(string(data))
			}
			if tc.valid && r.closes != 1 || !tc.valid && r.closes != 0 {
				t.Fatal("closes", r.closes)
			}
		})
	}
	if _, err := ReadLimited(nil, 1); err == nil {
		t.Fatal("nil accepted")
	}
}
func TestReadAndCloseErrorsArePreserved(t *testing.T) {
	readErr, closeErr := errors.New("read marker"), errors.New("close marker")
	r := &reader{Reader: errorReader{readErr}, closeErr: closeErr}
	data, err := ReadLimited(r, 10)
	if data != nil || !errors.Is(err, readErr) || !errors.Is(err, closeErr) || r.closes != 1 {
		t.Fatal(data, err, r.closes)
	}
	r = &reader{Reader: strings.NewReader("data"), closeErr: closeErr}
	_, err = ReadLimited(r, 10)
	if !errors.Is(err, closeErr) || r.closes != 1 {
		t.Fatal(err, r.closes)
	}
}
func TestCloseDuringPanic(t *testing.T) {
	r := &reader{Reader: panicReader{}}
	func() {
		defer func() {
			if recover() == nil {
				t.Error("expected panic")
			}
		}()
		_, _ = ReadLimited(r, 10)
	}()
	if r.closes != 1 {
		t.Fatal("reader not closed during panic")
	}
}

type panicReader struct{}

func (panicReader) Read([]byte) (int, error) { panic("reader panic") }
