package main

import (
	"context"
	"crypto/sha256"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"strconv"
	"sync"
	"syscall"
)

func defaultDataDirectory() (string, error) {
	if v := os.Getenv("ACADEMY_DATA_DIR"); v != "" {
		abs, err := filepath.Abs(v)
		return abs, err
	}
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	base, err := filepath.EvalSymlinks(filepath.Dir(exe))
	if err != nil {
		base = filepath.Dir(exe)
	}
	// Portable layout: the executable sits in runtime/ below the program
	// folder carrying portable.json; data then lives next to the program
	// folder, mirroring server/instance-identity.js defaultDataDirectory.
	if _, err := os.Stat(filepath.Join(base, "portable.json")); err == nil {
		return filepath.Join(filepath.Dir(base), "data"), nil
	}
	if _, err := os.Stat(filepath.Join(filepath.Dir(base), "portable.json")); err == nil {
		return filepath.Join(filepath.Dir(filepath.Dir(base)), "data"), nil
	}
	return filepath.Join(base, "data"), nil
}

func instanceIdentity(dataDir string) string {
	exe, _ := os.Executable()
	resolved, err := filepath.EvalSymlinks(exe)
	if err != nil {
		resolved = exe
	}
	h := sha256.New()
	frame := func(kind, name, value string) {
		fmt.Fprintf(h, "%d:%d:", len(kind+":"+name), len(value))
		h.Write([]byte(kind + ":" + name))
		h.Write([]byte(value))
	}
	for _, kv := range [][2]string{
		{"root", filepath.Dir(resolved)},
		{"data", dataDir},
		{"node", resolved},
		{"version", runtime.Version()},
		{"architecture", runtime.GOARCH},
	} {
		frame("config", kv[0], kv[1])
	}
	return fmt.Sprintf("%x", h.Sum(nil))
}

func main() {
	os.Exit(run())
}

func run() int {
	for _, arg := range os.Args[1:] {
		if arg == "--identity" {
			dataDir, err := defaultDataDirectory()
			if err != nil {
				fmt.Fprintln(os.Stderr, "Не удалось определить каталог данных:", err)
				return 1
			}
			fmt.Println(instanceIdentity(dataDir))
			return 0
		}
		if arg == "--check" {
			return runSelfCheck()
		}
	}
	portStr := os.Getenv("PORT")
	port := 3001
	if portStr != "" {
		n, err := strconv.Atoi(portStr)
		if err != nil || n < 0 || n > 65535 {
			fmt.Fprintln(os.Stderr, "Некорректный порт сервера.")
			return 1
		}
		port = n
	}
	dataDir, err := defaultDataDirectory()
	if err != nil {
		fmt.Fprintln(os.Stderr, "Не удалось определить каталог данных:", err)
		return 1
	}
	dbPath := os.Getenv("ACADEMY_DB_PATH")
	if dbPath == "" {
		dbPath = filepath.Join(dataDir, "academy.db")
		dataDir = filepath.Dir(dbPath)
	} else if abs, err := filepath.Abs(dbPath); err == nil {
		dbPath = abs
		dataDir = filepath.Dir(dbPath)
	}

	listener, err := net.Listen("tcp", "127.0.0.1:"+strconv.Itoa(port))
	if err != nil {
		fmt.Fprintln(os.Stderr, "Не удалось запустить локальный сервер:", err)
		return 1
	}
	actualPort := listener.Addr().(*net.TCPAddr).Port

	var app *app
	var srv *http.Server
	failed := false
	// shutdown can be triggered from three goroutines (SIGINT/SIGTERM and
	// the HTTP shutdown endpoint), so the body runs exactly once.
	var shutdownOnce sync.Once
	shutdown := func() {
		shutdownOnce.Do(func() {
			fmt.Println("Остановка Go Backend Academy...")
			if app != nil {
				app.beginDrain()
			}
			if srv != nil {
				_ = srv.Shutdown(context.Background())
			}
			if app != nil {
				app.waitForDrain()
				app.closeLabs()
				if err := app.db.Close(); err != nil {
					failed = true
					fmt.Fprintln(os.Stderr, "Не удалось закрыть базу:", err)
				}
			}
			if failed {
				os.Exit(1)
			}
			os.Exit(0)
		})
	}

	ct, err := loadContent()
	if err != nil {
		fmt.Fprintln(os.Stderr, "Не удалось открыть данные приложения:", err)
		listener.Close()
		return 1
	}
	app, err = newApp(dbPath, dataDir, ct, instanceIdentity(dataDir), shutdown)
	if err != nil {
		fmt.Fprintln(os.Stderr, "Не удалось открыть данные приложения:", err)
		listener.Close()
		return 1
	}
	srv = &http.Server{Handler: app}

	// Automatic persistent PostgreSQL connection (mirrors server/app.js):
	// resume when the first-setup file says PostgreSQL is ready, or when an
	// existing database predates the setup file. Creation is only automatic
	// right after a completed setup.
	go func() {
		state := readFirstSetup(app.firstSetupPath)
		setupReady := false
		allowCreate := false
		if truthy(state["completed"]) {
			if rawSetup, ok := state["setup"].(map[string]any); ok && rawSetup != nil {
				skipped := asStringSlice(rawSetup["skipped"])
				if rawSetup["postgresReady"] == true && !containsStr(skipped, "postgres") {
					setupReady = true
					allowCreate = true
				}
			} else {
				setupReady = true
			}
		} else if app.existed {
			setupReady = true
		}
		if setupReady {
			app.pg.autoConnect(allowCreate)
		}
	}()

	// Signals are registered only now: before this point app/srv are not
	// yet assigned, and a signal in that tiny startup window keeps the
	// default action instead of racing the assignments.
	sigCh := make(chan os.Signal, 2)
	signal.Notify(sigCh, os.Interrupt, syscall.SIGTERM)
	go func() {
		<-sigCh
		shutdown()
	}()

	fmt.Printf("Go Backend Academy: http://127.0.0.1:%d | Данные: %s\n", actualPort, dataDir)
	if err := srv.Serve(listener); err != nil && err != http.ErrServerClosed {
		fmt.Fprintln(os.Stderr, "Не удалось запустить локальный сервер:", err)
		return 1
	}
	return 0
}

var _ = context.Background
