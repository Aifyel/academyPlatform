package main

import (
	"crypto/rand"
	"fmt"
	"regexp"
	"strings"
	"time"
)

var (
	uuidV4Re   = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)
	lessonIDRe = regexp.MustCompile(`^[a-z0-9-]{1,80}$`)
	testNameRe = regexp.MustCompile(`^Test[A-Z0-9_][A-Za-z0-9_]{0,100}$`)
	trimRe     = regexp.MustCompile(`^\s+|\s+$`)
)

func newUUID() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic(err)
	}
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

func validUUID(s string) bool { return uuidV4Re.MatchString(s) }

func isoNow() string { return isoFormat(time.Now().UTC()) }

func isoFormat(t time.Time) string {
	return t.UTC().Format("2006-01-02T15:04:05.000Z")
}

func parseISO(s string) (time.Time, bool) {
	if len(s) > 40 {
		return time.Time{}, false
	}
	t, err := time.Parse(time.RFC3339Nano, s)
	if err != nil {
		return time.Time{}, false
	}
	return t, true
}

func validTimestamp(v any) bool {
	s, ok := v.(string)
	if !ok {
		return false
	}
	_, ok = parseISO(s)
	return ok
}

func isWellFormed(s string) bool { return strings.ToValidUTF8(s, "") == s }

func textLenOK(s string, max int) bool { return len(s) <= max && isWellFormed(s) }

func trim(s string) string { return strings.TrimSpace(s) }

func jsonStr(v any) string {
	switch x := v.(type) {
	case string:
		return x
	case []byte:
		return string(x)
	default:
		return fmt.Sprintf("%v", v)
	}
}

func asInt64(v any) int64 {
	switch x := v.(type) {
	case int64:
		return x
	case int:
		return int64(x)
	case float64:
		return int64(x)
	case float32:
		return int64(x)
	case []byte:
		var n int64
		fmt.Sscan(string(x), &n)
		return n
	case string:
		var n int64
		fmt.Sscan(x, &n)
		return n
	default:
		return 0
	}
}

func asString(v any) string {
	if v == nil {
		return ""
	}
	if s, ok := v.(string); ok {
		return s
	}
	if b, ok := v.([]byte); ok {
		return string(b)
	}
	return fmt.Sprintf("%v", v)
}
