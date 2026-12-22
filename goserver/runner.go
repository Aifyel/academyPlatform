package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"
)

const (
	maxRunnerOutput = 100000
	runnerTimeout   = 60 * time.Second
)

type cmdResult struct {
	code       *int
	output     string
	failed     bool
	timedOut   bool
	truncated  bool
	cancelled  bool
	inputError bool
}

func runCommand(ctx context.Context, program string, args []string, opts struct {
	timeout   time.Duration
	maxOutput int
	env       []string
	input     *string
	cwd       string
}) cmdResult {
	if opts.timeout == 0 {
		opts.timeout = 5 * time.Second
	}
	if opts.maxOutput == 0 {
		opts.maxOutput = maxRunnerOutput
	}
	if ctx.Err() != nil {
		return cmdResult{cancelled: true}
	}
	cctx, cancel := context.WithCancel(ctx)
	defer cancel()
	cmd := exec.CommandContext(cctx, program, args...)
	cmd.Dir = opts.cwd
	if opts.env != nil {
		cmd.Env = opts.env
	}
	prepareProcessGroup(cmd)
	var outBuf bytes.Buffer
	truncated := false
	appendOut := func(p []byte) {
		s := string(p)
		if outBuf.Len() < opts.maxOutput {
			room := opts.maxOutput - outBuf.Len()
			if len(s) > room {
				s = s[:room]
			}
			outBuf.WriteString(s)
		}
		if outBuf.Len() >= opts.maxOutput {
			truncated = true
		}
	}
	cmd.Stdout = writerFunc(appendOut)
	cmd.Stderr = writerFunc(appendOut)
	var stdinPipe io.WriteCloser
	if opts.input != nil {
		pipe, err := cmd.StdinPipe()
		if err == nil {
			stdinPipe = pipe
		}
	} else {
		cmd.Stdin = nil
	}
	timedOut := false
	timer := time.AfterFunc(opts.timeout, func() {
		timedOut = true
		killProcessTree(cmd)
	})
	defer timer.Stop()
	done := make(chan error, 1)
	startErr := cmd.Start()
	if startErr != nil {
		return cmdResult{output: "Не удалось запустить локальную команду", failed: true}
	}
	if stdinPipe != nil {
		go func() {
			_, _ = io.WriteString(stdinPipe, *opts.input)
			stdinPipe.Close()
		}()
	}
	go func() { done <- cmd.Wait() }()
	select {
	case err := <-done:
		timer.Stop()
		res := cmdResult{output: outBuf.String(), truncated: truncated, timedOut: timedOut}
		if ctx.Err() != nil && timedOut == false {
			// context was cancelled by caller
			if ctx.Err() == context.Canceled {
				res.cancelled = true
			}
		}
		if err != nil {
			if exitErr, ok := err.(*exec.ExitError); ok {
				code := exitErr.ExitCode()
				res.code = &code
			} else if timedOut || ctx.Err() != nil {
				// killed by us
			} else {
				res.failed = true
			}
		} else {
			code := 0
			res.code = &code
		}
		if timedOut {
			res.timedOut = true
		}
		return res
	case <-ctx.Done():
		killProcessTree(cmd)
		<-done
		return cmdResult{output: outBuf.String(), truncated: truncated, cancelled: true, timedOut: timedOut}
	}
}

type writerFunc func([]byte)

func (f writerFunc) Write(p []byte) (int, error) {
	f(p)
	return len(p), nil
}

func prepareProcessGroup(cmd *exec.Cmd) {
	if cmd != nil {
		setProcessGroup(cmd)
	}
}

func killProcessTree(cmd *exec.Cmd) {
	if cmd == nil || cmd.Process == nil {
		return
	}
	pid := cmd.Process.Pid
	if pid <= 0 {
		return
	}
	killTree(pid)
}

type goInfo struct {
	available bool
	binary    string
	gofmtPath string
	version   string // major.minor
	full      string
}

type localGoRunner struct {
	enabled  bool
	ct       *content
	goBinary string
	mu       sync.Mutex
	sem      chan struct{}
	inflight int
	closed   bool
	cached   *goInfo
	goModVer string
	// cacheDir holds the persistent Go build/module cache (under the data
	// directory). A fresh GOCACHE per run forced the toolchain to rebuild
	// the standard library on every execution (several seconds even for
	// hello-world); reusing it makes repeat runs link-only.
	cacheDir string
}

func newLocalGoRunner(ct *content, enabled bool, cacheDir string) *localGoRunner {
	// Parallel runs: the toolchain build cache tolerates concurrent use,
	// so independent executions no longer serialize behind one busy flag.
	slots := runtime.NumCPU()
	if slots < 2 {
		slots = 2
	}
	if slots > 8 {
		slots = 8
	}
	return &localGoRunner{
		enabled: enabled, ct: ct, cacheDir: cacheDir,
		sem: make(chan struct{}, slots),
	}
}

// cacheSubdirs returns GOPATH/GOCACHE roots. With a persistent cacheDir they
// live under it (created on demand); otherwise they fall back to the
// per-run temporary directory.
func (r *localGoRunner) cacheSubdirs(dir string) (gopath, gocache string) {
	if r.cacheDir != "" {
		gopath = filepath.Join(r.cacheDir, "gopath")
		gocache = filepath.Join(r.cacheDir, "gocache")
		if os.MkdirAll(gopath, 0o755) == nil && os.MkdirAll(gocache, 0o755) == nil {
			return gopath, gocache
		}
	}
	return filepath.Join(dir, ".gopath"), filepath.Join(dir, ".gocache")
}

func (r *localGoRunner) resolveGo() *goInfo {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.cached != nil {
		return r.cached
	}
	binary := r.goBinary
	if binary == "" {
		binary = os.Getenv("ACADEMY_GO_BINARY")
	}
	if binary == "" {
		binary = "go"
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	res := runCommand(ctx, binary, []string{"version"}, struct {
		timeout   time.Duration
		maxOutput int
		env       []string
		input     *string
		cwd       string
	}{timeout: 5 * time.Second, maxOutput: 2000})
	var info *goInfo
	if res.code != nil && *res.code == 0 {
		m := regexp.MustCompile(`go(\d+)\.(\d+)(?:\.(\d+))?`).FindStringSubmatch(res.output)
		if m != nil {
			gofmtPath := "gofmt"
			if strings.Contains(binary, "/") || strings.Contains(binary, "\\") {
				name := "gofmt"
				if isWindows() {
					name = "gofmt.exe"
				}
				gofmtPath = filepath.Join(filepath.Dir(binary), name)
			}
			info = &goInfo{available: true, binary: binary, gofmtPath: gofmtPath, version: m[1] + "." + m[2], full: strings.TrimSpace(res.output)}
		}
	}
	if info == nil {
		return &goInfo{available: false, binary: binary}
	}
	r.cached = info
	return info
}

func isWindows() bool { return os.PathSeparator == '\\' }

func (r *localGoRunner) disabledStatus() map[string]any {
	return map[string]any{"available": false, "status": "Runner Unavailable", "message": "Runner выключен. См. инструкцию по настройке локального Go."}
}

func (r *localGoRunner) missingStatus(binary string) map[string]any {
	return map[string]any{
		"available": false, "status": "Runner Unavailable", "reason": "go_missing", "goPath": binary,
		"message": fmt.Sprintf("Локальный Go не найден: команда \"%s\" недоступна. Установите Go с https://go.dev/dl/ и убедитесь, что его каталог добавлен в PATH, затем нажмите «Проверить снова». Если Go установлен в нестандартное место, укажите путь к исполняемому файлу в переменной окружения ACADEMY_GO_BINARY.", binary),
	}
}

func (r *localGoRunner) Status() map[string]any {
	if !r.enabled {
		return r.disabledStatus()
	}
	info := r.resolveGo()
	if !info.available {
		return r.missingStatus(info.binary)
	}
	return map[string]any{
		"available": true, "status": "Ready",
		"message":   fmt.Sprintf("Найден локальный Go (%s). Код заданий выполняется прямо на вашем компьютере, без Docker-контейнера.", info.full),
		"goVersion": info.version, "goBinary": info.full, "goPath": info.binary,
	}
}

func (r *localGoRunner) PrepareImage() map[string]any { return r.Status() }
func (r *localGoRunner) RetryCleanup() map[string]any { return r.Status() }

func goEnv(dir, gopath, gocache string, extra map[string]string) []string {
	env := map[string]string{}
	for _, kv := range os.Environ() {
		if i := strings.Index(kv, "="); i >= 0 {
			env[kv[:i]] = kv[i+1:]
		}
	}
	env["HOME"] = dir
	env["GOPATH"] = gopath
	env["GOCACHE"] = gocache
	env["GOMODCACHE"] = filepath.Join(gopath, "pkg", "mod")
	env["GOPROXY"] = "off"
	env["GOSUMDB"] = "off"
	env["GOTOOLCHAIN"] = "local"
	env["GOWORK"] = "off"
	env["GOENV"] = "off"
	env["CGO_ENABLED"] = "0"
	for k, v := range extra {
		env[k] = v
	}
	out := make([]string, 0, len(env))
	for k, v := range env {
		out = append(out, k+"="+v)
	}
	return out
}

func binName() string {
	if isWindows() {
		return ".academy-run-bin.exe"
	}
	return ".academy-run-bin"
}

var compileErrRe = regexp.MustCompile(`(?i)syntax error|undefined:|cannot use |build failed|expected |declared and not used`)

func mapProgramResult(res cmdResult, mode string) map[string]any {
	if res.timedOut {
		return map[string]any{"status": "Time Limit Exceeded", "message": "Превышено время запуска.", "output": res.output}
	}
	if res.failed || res.code == nil || *res.code == 125 || *res.code == 126 || *res.code == 127 {
		return map[string]any{"status": "Runner Unavailable", "message": "Собранная программа не запущена.", "output": res.output}
	}
	if res.inputError {
		return map[string]any{"status": "Input Error", "message": "Передача стандартного ввода прервалась; программа могла получить не все данные.", "output": res.output}
	}
	if res.truncated {
		return map[string]any{"status": "Output Limit Exceeded", "message": "Превышен лимит вывода.", "output": res.output}
	}
	if *res.code == 0 {
		if mode == "format" {
			return map[string]any{"status": "Formatted", "message": "Форматирование завершено.", "output": res.output}
		}
		return map[string]any{"status": "Completed", "message": "Программа завершена.", "output": res.output}
	}
	status := "Runtime Error"
	if compileErrRe.MatchString(res.output) {
		status = "Compilation Error"
	}
	return map[string]any{"status": status, "message": "Запуск завершился с ошибкой. Подробности ниже.", "output": res.output}
}

func mapBuildResult(res cmdResult) map[string]any {
	if res.timedOut {
		return map[string]any{"status": "Time Limit Exceeded", "message": "Превышено время компиляции.", "output": res.output}
	}
	if res.failed || res.code == nil {
		return map[string]any{"status": "Runner Unavailable", "message": "Локальная компиляция не запущена. Проверьте доступность команды go.", "output": res.output}
	}
	if *res.code != 0 {
		return map[string]any{"status": "Compilation Error", "message": "Компиляция не прошла. Проверьте сообщение компилятора.", "output": res.output}
	}
	return nil
}

func parseGoTest(res cmdResult, expected []string) map[string]any {
	if res.timedOut {
		return map[string]any{"status": "Time Limit Exceeded", "message": "Превышено общее время компиляции и тестов.", "output": res.output}
	}
	if res.failed || res.code == nil || *res.code == 125 || *res.code == 126 || *res.code == 127 {
		return map[string]any{"status": "Runner Unavailable", "message": "Локальный Go не смог запустить проверку. Проверьте доступность команды go и повторите попытку.", "output": res.output}
	}
	tests := map[string]string{}
	var order []string
	text := &strings.Builder{}
	packageFailed, packagePassed := false, false
	for _, line := range strings.Split(res.output, "\n") {
		var e struct {
			Output string
			Test   string
			Action string
		}
		if json.Unmarshal([]byte(line), &e) == nil && (e.Output != "" || e.Test != "" || e.Action != "") {
			text.WriteString(e.Output)
			if e.Test != "" && (e.Action == "pass" || e.Action == "fail" || e.Action == "skip") {
				if _, exists := tests[e.Test]; !exists {
					order = append(order, e.Test)
				}
				tests[e.Test] = e.Action
			}
			if e.Test == "" && e.Action == "fail" {
				packageFailed = true
			}
			if e.Test == "" && e.Action == "pass" {
				packagePassed = true
			}
		} else if strings.TrimSpace(line) != "" {
			text.WriteString(line + "\n")
		}
	}
	outcomes := []map[string]any{}
	anyPass, anyFail := false, false
	for _, name := range order {
		outcomes = append(outcomes, map[string]any{"name": name, "status": tests[name]})
		if tests[name] == "pass" {
			anyPass = true
		}
		if tests[name] == "fail" {
			anyFail = true
		}
	}
	outText := text.String()
	if res.truncated {
		outText += "\n[Вывод обрезан по ограничению размера]"
	}
	allExpectedPass := len(expected) > 0
	for _, t := range expected {
		if tests[t] != "pass" {
			allExpectedPass = false
		}
	}
	if *res.code == 0 && !res.truncated && !packageFailed && packagePassed && allExpectedPass && anyPass && !anyFail {
		return map[string]any{"status": "Accepted", "message": "Все выполненные тесты прошли.", "tests": outcomes, "output": outText}
	}
	if regexp.MustCompile(`(?i)panic:|fatal error:|signal: (killed|aborted)`).MatchString(outText) {
		return map[string]any{"status": "Runtime Error", "message": "Программа завершилась с ошибкой во время выполнения.", "tests": outcomes, "output": outText}
	}
	if *res.code != 0 && anyFail {
		return map[string]any{"status": "Wrong Answer", "message": "Один или несколько тестов не прошли.", "tests": outcomes, "output": outText}
	}
	if *res.code != 0 && regexp.MustCompile(`(?i)\[build failed\]|build failed|syntax error|undefined:|cannot use |cannot find package|no required module provides|\bexpected ('|\w)`).MatchString(outText) {
		return map[string]any{"status": "Compilation Error", "message": "Компиляция не прошла. Проверьте сообщение компилятора.", "tests": outcomes, "output": outText}
	}
	return map[string]any{"status": "Internal Error", "message": "Не удалось достоверно определить результат проверки.", "tests": outcomes, "output": outText}
}

func (r *localGoRunner) tryBusy() bool {
	select {
	case r.sem <- struct{}{}:
		r.mu.Lock()
		r.inflight++
		r.mu.Unlock()
		return true
	default:
		return false
	}
}

func (r *localGoRunner) freeBusy() {
	<-r.sem
	r.mu.Lock()
	r.inflight--
	r.mu.Unlock()
}

func cancelledResult() map[string]any {
	return map[string]any{"status": "Cancelled", "message": "Запуск отменён.", "output": ""}
}

type runOpts struct {
	timeout   time.Duration
	maxOutput int
	env       []string
	input     *string
	cwd       string
}

func (r *localGoRunner) Run(ctx context.Context, exercise, code, mode string, stdin *string, args []string) map[string]any {
	playground := exercise == "playground"
	var spec *exerciseSpec
	if !playground {
		s, err := r.ct.loadExercise(exercise)
		if err != nil {
			return map[string]any{"status": "Internal Error", "message": "Задание или его тесты недоступны либо имеют некорректную конфигурацию.", "output": ""}
		}
		spec = s
	}
	validMode := (playground && (mode == "program" || mode == "format")) || (!playground && (mode == "open" || mode == "full"))
	if !validMode || len(code) > 100000 {
		return map[string]any{"status": "Internal Error", "message": "Некорректный код или режим проверки.", "output": ""}
	}
	if !r.tryBusy() {
		return map[string]any{"status": "Runner Unavailable", "message": "Другая проверка уже выполняется.", "output": ""}
	}
	defer r.freeBusy()
	if ctx.Err() != nil {
		return cancelledResult()
	}
	if !r.enabled {
		m := r.disabledStatus()
		m["output"] = ""
		return m
	}
	info := r.resolveGo()
	if !info.available {
		m := r.missingStatus(info.binary)
		m["output"] = ""
		return m
	}
	dir, err := os.MkdirTemp("", "academy-run-")
	if err != nil {
		return map[string]any{"status": "Internal Error", "message": "Не удалось подготовить проверку.", "output": err.Error()}
	}
	defer os.RemoveAll(dir)
	name := "main.go"
	if !playground {
		name = "solution.go"
	}
	if err := os.WriteFile(filepath.Join(dir, name), []byte(code), 0o644); err != nil {
		return map[string]any{"status": "Internal Error", "message": "Не удалось подготовить проверку.", "output": err.Error()}
	}
	_ = os.WriteFile(filepath.Join(dir, "go.mod"), []byte("module academy.local/solution\n\ngo "+info.version+"\n"), 0o644)
	if !playground {
		_ = os.WriteFile(filepath.Join(dir, "open_test.go"), []byte(spec.open), 0o644)
		if mode == "full" {
			_ = os.WriteFile(filepath.Join(dir, "hidden_test.go"), []byte(spec.hidden), 0o644)
		}
	}
	gopath, gocache := r.cacheSubdirs(dir)
	env := goEnv(dir, gopath, gocache, nil)
	if playground && mode == "format" {
		res := runCommand(ctx, info.gofmtPath, []string{filepath.Join(dir, "main.go")}, runOpts{timeout: runnerTimeout, maxOutput: maxRunnerOutput, env: env, cwd: dir})
		if res.cancelled || ctx.Err() != nil {
			return cancelledResult()
		}
		if res.failed || res.code == nil {
			return map[string]any{"status": "Runner Unavailable", "message": "Команда gofmt не запущена. Проверьте установку Go.", "output": res.output}
		}
		return mapProgramResult(res, "format")
	}
	if playground {
		built := runCommand(ctx, info.binary, []string{"build", "-o", filepath.Join(dir, binName()), "."}, runOpts{timeout: runnerTimeout, maxOutput: maxRunnerOutput, env: env, cwd: dir})
		if built.cancelled || ctx.Err() != nil {
			return cancelledResult()
		}
		if fail := mapBuildResult(built); fail != nil {
			return fail
		}
		res := runCommand(ctx, filepath.Join(dir, binName()), argsOrNil(args), runOpts{timeout: runnerTimeout, maxOutput: maxRunnerOutput, env: env, cwd: dir, input: stdin})
		if res.cancelled || ctx.Err() != nil {
			return cancelledResult()
		}
		return mapProgramResult(res, "program")
	}
	res := runCommand(ctx, info.binary, []string{"test", "-json", "-count=1", "-timeout=15s", "."}, runOpts{timeout: runnerTimeout, maxOutput: maxRunnerOutput, env: env, cwd: dir})
	if res.cancelled || ctx.Err() != nil {
		return cancelledResult()
	}
	expected := spec.openTests
	if mode == "full" {
		expected = append(append([]string{}, spec.openTests...), spec.hiddenTests...)
	}
	return parseGoTest(res, expected)
}

func argsOrNil(a []string) []string {
	if a == nil {
		return []string{}
	}
	return a
}

func stringSliceFromAny(v any) []string {
	arr, ok := v.([]any)
	if !ok {
		return nil
	}
	out := []string{}
	for _, item := range arr {
		if s, ok := item.(string); ok {
			out = append(out, s)
		}
	}
	return out
}

type projectFile struct {
	Path    string
	Content []byte
}

func (r *localGoRunner) RunProject(ctx context.Context, files []map[string]any, mode, assignment string, stdin *string, runTarget string, args []string, moduleProxy map[string]any) map[string]any {
	var specSource string
	var specTests []string
	if mode == "assignment" {
		src, tests, err := r.ct.loadProjectAssignment(assignment)
		if err != nil {
			return map[string]any{"status": "Internal Error", "message": "Задание или его тесты недоступны.", "output": ""}
		}
		specSource, specTests = src, tests
		for _, f := range files {
			p, _ := f["path"].(string)
			if strings.HasSuffix(strings.ToLower(p), "_test.go") {
				return map[string]any{"status": "Internal Error", "message": "При проверке задания пользовательские файлы _test.go не допускаются.", "output": ""}
			}
		}
	}
	// validation of files already done by handler (validateGoProject)
	if !r.tryBusy() {
		return map[string]any{"status": "Runner Unavailable", "message": "Другая проверка уже выполняется.", "output": ""}
	}
	defer r.freeBusy()
	if ctx.Err() != nil {
		return cancelledResult()
	}
	if !r.enabled {
		m := r.disabledStatus()
		m["output"] = ""
		return m
	}
	info := r.resolveGo()
	if !info.available {
		m := r.missingStatus(info.binary)
		m["output"] = ""
		return m
	}
	dir, err := os.MkdirTemp("", "academy-project-")
	if err != nil {
		return map[string]any{"status": "Internal Error", "message": "Не удалось подготовить проект.", "output": err.Error()}
	}
	defer os.RemoveAll(dir)
	write := func(rel string, content []byte) error {
		target := filepath.Join(dir, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return err
		}
		return os.WriteFile(target, content, 0o644)
	}
	hasGoMod := false
	for _, f := range files {
		if f["path"] == "go.mod" {
			hasGoMod = true
		}
	}
	if !hasGoMod {
		_ = write("go.mod", []byte("module academy.local/project\n\ngo "+info.version+"\n"))
	}
	for _, f := range files {
		p, _ := f["path"].(string)
		c, _ := f["content"].(string)
		if err := write(p, []byte(c)); err != nil {
			return map[string]any{"status": "Internal Error", "message": "Не удалось подготовить проект.", "output": err.Error()}
		}
	}
	var proxyRoot string
	if moduleProxy != nil {
		proxyRoot = filepath.Join(dir, ".academy-go-proxy")
		_ = os.MkdirAll(proxyRoot, 0o755)
		if fl, ok := moduleProxy["files"].([]any); ok {
			for _, fRaw := range fl {
				if fm, ok := fRaw.(map[string]any); ok {
					p, _ := fm["path"].(string)
					d, _ := fm["data"].(string)
					raw, derr := base64.StdEncoding.DecodeString(d)
					if derr == nil {
						target := filepath.Join(proxyRoot, filepath.FromSlash(p))
						_ = os.MkdirAll(filepath.Dir(target), 0o755)
						_ = os.WriteFile(target, raw, 0o644)
					}
				}
			}
		}
	}
	if specSource != "" {
		_ = write("academy_check_test.go", []byte(specSource))
	}
	extra := map[string]string{}
	if moduleProxy != nil {
		u := &url.URL{Scheme: "file", Path: filepath.ToSlash(proxyRoot)}
		extra["GOPROXY"] = u.String()
	}
	gopath, gocache := r.cacheSubdirs(dir)
	env := goEnv(dir, gopath, gocache, extra)
	opts := runOpts{timeout: runnerTimeout, maxOutput: maxRunnerOutput, env: env, cwd: dir}
	if mode == "run" {
		target := runTarget
		if target == "" {
			target = "."
		}
		built := runCommand(ctx, info.binary, []string{"build", "-o", filepath.Join(dir, binName()), target}, opts)
		if built.cancelled || ctx.Err() != nil {
			return cancelledResult()
		}
		if fail := mapBuildResult(built); fail != nil {
			return fail
		}
		ro := opts
		ro.input = stdin
		res := runCommand(ctx, filepath.Join(dir, binName()), argsOrNil(args), ro)
		if res.cancelled || ctx.Err() != nil {
			return cancelledResult()
		}
		return mapProgramResult(res, "run")
	}
	if mode == "build" {
		res := runCommand(ctx, info.binary, []string{"build", "./..."}, opts)
		if res.timedOut {
			return map[string]any{"status": "Time Limit Exceeded", "message": "Превышено время сборки.", "output": res.output}
		}
		if res.failed || res.code == nil {
			return map[string]any{"status": "Runner Unavailable", "message": "Локальная сборка не запущена. Проверьте доступность команды go.", "output": res.output}
		}
		if res.truncated {
			return map[string]any{"status": "Output Limit Exceeded", "message": "Вывод превышает ограничение.", "output": res.output}
		}
		if *res.code == 0 {
			return map[string]any{"status": "Completed", "message": "Сборка завершилась успешно; файлы сборки не сохраняются.", "output": res.output}
		}
		return map[string]any{"status": "Failed", "message": "Команда завершилась с ошибкой. Подробности ниже.", "output": res.output}
	}
	var testArgs []string
	if mode == "assignment" {
		testArgs = []string{"test", "-json", "-count=1", "-timeout=15s", "."}
	} else {
		testArgs = []string{"test", "-count=1", "-timeout=15s", "./..."}
	}
	res := runCommand(ctx, info.binary, testArgs, opts)
	if res.cancelled || ctx.Err() != nil {
		return cancelledResult()
	}
	if specSource != "" {
		return parseGoTest(res, specTests)
	}
	if res.timedOut {
		return map[string]any{"status": "Time Limit Exceeded", "message": "Превышено время выполнения проекта.", "output": res.output}
	}
	if res.failed || res.code == nil || *res.code == 125 || *res.code == 126 || *res.code == 127 {
		return map[string]any{"status": "Runner Unavailable", "message": "Локальная команда не запущена.", "output": res.output}
	}
	if res.truncated {
		return map[string]any{"status": "Output Limit Exceeded", "message": "Вывод превышает ограничение.", "output": res.output}
	}
	if *res.code == 0 {
		return map[string]any{"status": "Completed", "message": "Команда go test завершилась успешно; наличие тестов не проверяется.", "output": res.output}
	}
	return map[string]any{"status": "Failed", "message": "Команда завершилась с ошибкой. Подробности ниже.", "output": res.output}
}

func (r *localGoRunner) Close() {
	r.mu.Lock()
	r.closed = true
	r.mu.Unlock()
	for {
		r.mu.Lock()
		inflight := r.inflight
		r.mu.Unlock()
		if inflight == 0 {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
}

var _ = syscall.SIGTERM
