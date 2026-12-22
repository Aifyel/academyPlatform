//go:build !windows

package main

import (
	"os/exec"
	"syscall"
	"time"
)

func setProcessGroup(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
}

func killTree(pid int) {
	// Negative pid targets the whole process group (child is group leader).
	// Mirror the JS runner: SIGTERM first, brief grace period, then SIGKILL.
	_ = syscall.Kill(-pid, syscall.SIGTERM)
	for i := 0; i < 40; i++ {
		if err := syscall.Kill(-pid, 0); err != nil {
			return
		}
		time.Sleep(25 * time.Millisecond)
	}
	_ = syscall.Kill(-pid, syscall.SIGKILL)
}
