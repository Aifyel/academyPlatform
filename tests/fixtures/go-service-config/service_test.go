package service

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"testing"
)

func TestLoadConfig(t *testing.T) {
	for _, tc := range []struct {
		name, raw, want  string
		present, invalid bool
	}{
		{"default", "", "127.0.0.1:8080", false, false},
		{"minimum", "1", "127.0.0.1:1", true, false},
		{"maximum", "65535", "127.0.0.1:65535", true, false},
		{"empty", "", "", true, true},
		{"zero", "0", "", true, true},
		{"too large", "65536", "", true, true},
		{"invalid", "abc", "", true, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cfg, err := LoadConfig(func(key string) (string, bool) {
				if key != "PORT" {
					t.Fatalf("unexpected key: %s", key)
				}
				return tc.raw, tc.present
			})
			if (err != nil) != tc.invalid || cfg.Address != tc.want {
				t.Fatalf("config=%+v err=%v", cfg, err)
			}
		})
	}
}
func TestLogStarted(t *testing.T) {
	var out bytes.Buffer
	logger := slog.New(slog.NewJSONHandler(&out, nil))
	LogStarted(logger, Config{Address: "127.0.0.1:8080"})
	var record map[string]any
	if err := json.Unmarshal(out.Bytes(), &record); err != nil {
		t.Fatal(err)
	}
	if record["msg"] != "service starting" || record["address"] != "127.0.0.1:8080" || record["level"] != "INFO" {
		t.Fatal(record)
	}
}
