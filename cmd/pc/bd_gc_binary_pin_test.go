package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/honki12345/plasma-city/internal/beads/contract"
	"github.com/honki12345/plasma-city/internal/fsys"
)

// stubRemovedGCExecutable makes the invoking executable an absolute path that no
// longer exists: the residual real trigger for the fail-closed resolver. A
// Homebrew or Nix upgrade that removes the old Cellar/store directory
// /proc/self/exe resolved through leaves a still-running supervisor exactly here.
func stubRemovedGCExecutable(t *testing.T) string {
	t.Helper()
	removed := filepath.Join(t.TempDir(), "bin", "pc")
	previous := resolveInvokingExecutable
	resolveInvokingExecutable = func() (string, error) { return removed, nil }
	t.Cleanup(func() { resolveInvokingExecutable = previous })
	return removed
}

// TestLegacyBdRunnersSurviveARemovedGCExecutable pins the legacy half of the
// split. main never set PC_BIN for pc's own bd invocations, so an upgrade that
// unlinked the running binary's path left PC_BIN stale and everything else
// working. Refusing instead takes down the running supervisor's reconciler,
// store opens, health, recover and its own SIGTERM shutdown — leaving the
// managed Dolt server unstopped — until the process restarts.
func TestLegacyBdRunnersSurviveARemovedGCExecutable(t *testing.T) {
	removed := stubRemovedGCExecutable(t)
	ambientPath := os.Getenv("PATH")
	if _, err := resolveBdInvokingGCBinary(); err == nil {
		t.Fatal("fixture did not make the strict resolver fail")
	}

	// With no pc left to run, the fallback must decline rather than hand the bd
	// script the path the strict resolver just proved gone: pc-beads-bd.sh takes
	// any non-empty PC_BIN as authoritative and dies when the exec fails, so a
	// dead pin turns recover into a stop that never restarts the managed Dolt.
	// Only an empty PC_BIN reaches the script's shell-native fallbacks.
	t.Setenv("PATH", t.TempDir())
	if fallback := bestEffortInvokingGCBinary(); fallback != "" {
		t.Fatalf("bestEffortInvokingGCBinary = %q, want no pin at all (removed %q)", fallback, removed)
	}
	env := map[string]string{"BEADS_DIR": "/tmp/x/.beads"}
	pinBdGCEnvironmentBestEffort(env)
	if got, pinned := env["PC_BIN"]; pinned {
		t.Fatalf("PC_BIN = %q, want it left for the environment to answer", got)
	}

	// A pc that does still exist is worth pinning.
	onPath := filepath.Join(t.TempDir(), "pc")
	if err := os.WriteFile(onPath, []byte("#!/bin/sh\nexit 0\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", filepath.Dir(onPath))
	env = map[string]string{}
	pinBdGCEnvironmentBestEffort(env)
	if env["PC_BIN"] != onPath {
		t.Fatalf("PC_BIN = %q, want the pc still installed on PATH %q", env["PC_BIN"], onPath)
	}

	t.Setenv("PATH", ambientPath)
	city := t.TempDir()
	runner := bdCommandRunnerWithManagedRetryErr(city, func(dir string) (map[string]string, error) {
		return map[string]string{"BEADS_DIR": filepath.Join(dir, ".beads")}, nil
	})
	if runner == nil {
		t.Fatal("bdCommandRunnerWithManagedRetryErr returned no runner")
	}
	// The runner builds its env lazily, so drive it and require that the refusal
	// is not the reason it fails. A missing `true` binary would be a fixture
	// problem, not the behavior under test.
	if _, err := runner(city, "true"); err != nil && strings.Contains(err.Error(), "canonicalize invoking pc executable") {
		t.Fatalf("legacy bd runner refused over an uncanonicalizable pc: %v", err)
	}
}

// TestLoadBearingGCBinPinsStayStrict is the other half: where bd re-invokes pc
// through a hook, an unverifiable PC_BIN is a refusal, not a warning.
func TestLoadBearingGCBinPinsStayStrict(t *testing.T) {
	stubRemovedGCExecutable(t)

	t.Run("bd store bridge", func(t *testing.T) {
		env := map[string]string{}
		if err := pinBdGCEnvironment(env); err == nil {
			t.Fatal("pinBdGCEnvironment accepted an uncanonicalizable pc executable")
		}
		if _, ok := env["PC_BIN"]; ok {
			t.Fatalf("a refused pin still wrote PC_BIN = %q", env["PC_BIN"])
		}
	})

	t.Run("provider-owned lifecycle env", func(t *testing.T) {
		city := t.TempDir()
		if err := os.WriteFile(filepath.Join(city, "city.toml"), []byte("[workspace]\nname = \"owned\"\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.MkdirAll(filepath.Join(city, ".beads"), 0o700); err != nil {
			t.Fatal(err)
		}
		if _, err := contract.EnsureCanonicalMetadata(fsys.OSFS{}, filepath.Join(city, ".beads", "metadata.json"), contract.MetadataState{
			Database:     "dolt",
			Backend:      "dolt",
			DoltMode:     "proxied-server",
			DoltDatabase: "hq",
		}); err != nil {
			t.Fatal(err)
		}
		owned, err := cityScopeProviderOwned(city)
		if err != nil || !owned {
			t.Fatalf("fixture is not provider-owned: (%t, %v)", owned, err)
		}
		previous := resolveProviderLifecycleGCBinary
		resolveProviderLifecycleGCBinary = resolveBdInvokingGCBinary
		t.Cleanup(func() { resolveProviderLifecycleGCBinary = previous })

		if _, err := providerLifecycleProcessEnvFromBase(city, "exec:"+gcBeadsBdScriptPath(city), nil); err == nil {
			t.Fatal("provider-owned lifecycle env accepted an uncanonicalizable pc executable")
		}
	})
}
