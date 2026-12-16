package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"testing"
)

//nolint:unused // exercised by native_dolt_rebind_integration_test.go
var (
	testGCBinaryOnce sync.Once
	testGCBinaryPath string
	testGCBinaryErr  error
)

// reexecGCTestBinaryForTests returns the current Go test executable through a
// symlink named pc. TestMain recognizes that basename and dispatches the
// supplied arguments through the real CLI command tree without rebuilding pc.
func reexecGCTestBinaryForTests(t *testing.T) string {
	t.Helper()
	testExecutable, err := os.Executable()
	if err != nil {
		t.Fatalf("resolve test executable: %v", err)
	}
	gcPath := filepath.Join(t.TempDir(), "pc")
	if err := os.Symlink(testExecutable, gcPath); err != nil {
		t.Fatalf("symlink test executable as pc: %v", err)
	}
	return gcPath
}

//nolint:unused // exercised by native_dolt_rebind_integration_test.go
func currentGCBinaryForTests(t *testing.T) string {
	t.Helper()
	testGCBinaryOnce.Do(func() {
		sweepOrphanPIDPrefixedDirs(os.TempDir(), testGCBinaryDirPrefix)
		buildDir, err := os.MkdirTemp("", pidPrefixedTempPattern(testGCBinaryDirPrefix))
		if err != nil {
			testGCBinaryErr = fmt.Errorf("mktemp pc binary dir: %w", err)
			return
		}
		realBinPath := filepath.Join(buildDir, "pc-real")
		binPath := filepath.Join(buildDir, "pc")
		wd, err := os.Getwd()
		if err != nil {
			testGCBinaryErr = fmt.Errorf("getwd: %w", err)
			return
		}
		cmd := exec.Command("go", "build", "-o", realBinPath, ".")
		cmd.Dir = wd
		out, err := cmd.CombinedOutput()
		if err != nil {
			testGCBinaryErr = fmt.Errorf("go build -o %s .: %w\n%s", realBinPath, err, string(out))
			return
		}
		wrapper := fmt.Sprintf("#!/bin/sh\nexport %s=1\nif [ -z \"${%s:-}\" ]; then\n  export %s=$PPID\nfi\nexec %q \"$@\"\n",
			managedDoltTestModeEnv,
			managedDoltTestParentPIDEnv,
			managedDoltTestParentPIDEnv,
			realBinPath,
		)
		if err := os.WriteFile(binPath, []byte(wrapper), 0o755); err != nil {
			testGCBinaryErr = fmt.Errorf("write pc test wrapper: %w", err)
			return
		}
		testGCBinaryPath = binPath
	})
	if testGCBinaryErr != nil {
		t.Fatal(testGCBinaryErr)
	}
	return testGCBinaryPath
}
