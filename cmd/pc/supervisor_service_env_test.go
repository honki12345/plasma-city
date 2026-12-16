package main

import (
	"bytes"
	"strings"
	"testing"
)

func TestSupervisorServiceInstallDisabledValues(t *testing.T) {
	for _, v := range []string{"none", "OFF", " 0 ", "false", "no"} {
		t.Setenv(supervisorServiceEnv, v)
		if !supervisorServiceInstallDisabled() {
			t.Errorf("%s=%q: want disabled", supervisorServiceEnv, v)
		}
	}
	for _, v := range []string{"", "launchd", "1"} {
		t.Setenv(supervisorServiceEnv, v)
		if supervisorServiceInstallDisabled() {
			t.Errorf("%s=%q: want enabled", supervisorServiceEnv, v)
		}
	}
}

// PC_SUPERVISOR_SERVICE=none refuses `pc supervisor install` before any
// service file path is computed or written.
func TestDoSupervisorInstallRefusedWhenServiceDisabled(t *testing.T) {
	t.Setenv(supervisorServiceEnv, "none")
	var stdout, stderr bytes.Buffer
	if code := doSupervisorInstall(&stdout, &stderr); code != 1 {
		t.Fatalf("code = %d, want 1", code)
	}
	if !strings.Contains(stderr.String(), supervisorServiceEnv) {
		t.Fatalf("stderr = %q, want it to name %s", stderr.String(), supervisorServiceEnv)
	}
}

// With the service disabled, ensureSupervisorRunning (what `pc register` and
// `pc start` call) reuses a running supervisor and never reaches install.
func TestEnsureSupervisorRunningSkipsInstallWhenServiceDisabled(t *testing.T) {
	t.Setenv(supervisorServiceEnv, "none")
	prev := supervisorAliveHook
	supervisorAliveHook = func() int { return 4242 }
	t.Cleanup(func() { supervisorAliveHook = prev })
	var stdout, stderr bytes.Buffer
	if code := ensureSupervisorRunning(&stdout, &stderr); code != 0 {
		t.Fatalf("code = %d, want 0; stderr=%s", code, stderr.String())
	}
	if strings.Contains(stdout.String()+stderr.String(), "install") {
		t.Fatalf("install path reached: stdout=%q stderr=%q", stdout.String(), stderr.String())
	}
}
