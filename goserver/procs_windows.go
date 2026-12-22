//go:build windows

package main

import (
	"fmt"
	"os/exec"
)

func setProcessGroup(cmd *exec.Cmd) {}

func killTree(pid int) {
	_ = exec.Command("taskkill", "/pid", fmt.Sprintf("%d", pid), "/T", "/F").Run()
}
