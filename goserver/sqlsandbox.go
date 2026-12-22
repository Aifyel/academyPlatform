package main

import (
	"context"
	"database/sql"
	"fmt"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

const sqlSeed = `CREATE TABLE users(id INTEGER PRIMARY KEY, name TEXT NOT NULL, city TEXT);
CREATE TABLE orders(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, total REAL NOT NULL, status TEXT NOT NULL);
INSERT INTO users VALUES(1,'Анна','Москва'),(2,'Илья','Томск'),(3,'Мария',NULL),(4,'Олег','Казань');
INSERT INTO orders VALUES(101,1,1200,'paid'),(102,1,450,'pending'),(103,2,900,'paid'),(104,3,0,'cancelled'),(105,2,2100,'paid');`

// runSQL mirrors server/sql.js + sql-worker.js: fresh in-memory SQLite seeded
// with users/orders, one SELECT/WITH statement, bounded result.
func runSQL(query string, ctx context.Context) map[string]any {
	if len(query) > 10000 || trim(query) == "" {
		return map[string]any{"ok": false, "error": "Введите запрос длиной не более 10000 символов."}
	}
	text := strings.TrimRight(query, "; \t\n\r")
	// JS: query.trim().replace(/;\s*$/,'') — remove one trailing semicolon after trim.
	text = trim(query)
	text = regexp.MustCompile(`;\s*$`).ReplaceAllString(text, "")
	if !regexp.MustCompile(`(?i)^(SELECT|WITH)\b`).MatchString(text) || strings.Contains(text, ";") {
		return map[string]any{"ok": false, "error": "Поддерживается один SELECT или WITH без внутренних точек с запятой."}
	}
	if ctx.Err() != nil {
		return map[string]any{"ok": false, "error": "Запрос отменён."}
	}
	// Each call runs against its own fresh in-memory database, so
	// concurrent sandbox queries are fully isolated and can run in
	// parallel (the previous global lock came from the single-threaded
	// Node worker model).

	qctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	db, err := sql.Open("sqlite3", ":memory:")
	if err != nil {
		return map[string]any{"ok": false, "error": "Ошибка учебной SQL-среды."}
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if _, err := db.ExecContext(qctx, sqlSeed); err != nil {
		return map[string]any{"ok": false, "error": errText(err)}
	}
	if _, err := db.ExecContext(qctx, `PRAGMA query_only=ON`); err != nil {
		return map[string]any{"ok": false, "error": errText(err)}
	}
	rows, err := db.QueryContext(qctx, text)
	if err != nil {
		if qctx.Err() == context.DeadlineExceeded {
			return map[string]any{"ok": false, "error": "Превышено время выполнения запроса."}
		}
		return map[string]any{"ok": false, "error": errText(err)}
	}
	defer rows.Close()
	columns, err := rows.Columns()
	if err != nil {
		return map[string]any{"ok": false, "error": errText(err)}
	}
	if len(columns) > 50 {
		return map[string]any{"ok": false, "error": "Слишком много столбцов (максимум 50)"}
	}
	const maxRows = 200
	const maxBytes = 256 * 1024
	const maxCell = 4096
	bytesUsed := len(marshalJSON(columns))
	var truncationReason string
	cellsTruncated := false
	resultRows := []any{}
	for rows.Next() {
		if len(resultRows) >= maxRows {
			truncationReason = "rows"
			break
		}
		vals := make([]any, len(columns))
		ptrs := make([]any, len(columns))
		for i := range vals {
			ptrs[i] = &vals[i]
		}
		if err := rows.Scan(ptrs...); err != nil {
			return map[string]any{"ok": false, "error": errText(err)}
		}
		rowCellsTruncated := false
		cells := make([]any, len(columns))
		for i, v := range vals {
			switch x := v.(type) {
			case []byte:
				cells[i] = fmt.Sprintf("[BLOB: %d байт]", len(x))
			case string:
				if len(x) > maxCell {
					rowCellsTruncated = true
					cut := maxCell
					for cut > 0 && !utf8.RuneStart(x[cut]) {
						cut--
					}
					// JS cuts by code units avoiding surrogate split; UTF-8 rune boundary is equivalent here.
					cells[i] = x[:cut] + "…"
				} else {
					cells[i] = x
				}
			default:
				cells[i] = v
			}
		}
		size := len(marshalJSON(cells)) + 1
		if bytesUsed+size > maxBytes {
			truncationReason = "size"
			break
		}
		if rowCellsTruncated {
			cellsTruncated = true
		}
		bytesUsed += size
		resultRows = append(resultRows, cells)
	}
	if err := rows.Err(); err != nil {
		if qctx.Err() == context.DeadlineExceeded {
			return map[string]any{"ok": false, "error": "Превышено время выполнения запроса."}
		}
		return map[string]any{"ok": false, "error": errText(err)}
	}
	return map[string]any{
		"ok": true, "columns": columns, "rows": resultRows,
		"truncated": truncationReason != "", "truncationReason": nilOrStr(truncationReason), "cellsTruncated": cellsTruncated,
	}
}

func nilOrStr(s string) any {
	if s == "" {
		return nil
	}
	return s
}

func errText(err error) string {
	msg := err.Error()
	// strip driver prefixes to resemble SQLite messages
	msg = strings.TrimPrefix(msg, "sqlite3: ")
	if len(msg) > 1000 {
		msg = msg[:1000]
	}
	return msg
}
