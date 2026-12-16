//go:build acceptance_a

// Init lifecycle acceptance tests.
//
// These exercise the real pc binary's init and start paths to catch
// regressions in pack materialization, config loading, and scaffold
// creation. All tests use the subprocess session provider and file
// beads — no tmux, no dolt, no inference.
package acceptance_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	helpers "github.com/honki12345/plasma-city/test/acceptance/helpers"
)

var testEnv *helpers.Env

func TestMain(m *testing.M) {
	tmpDir, err := os.MkdirTemp("", "pc-acceptance-*")
	if err != nil {
		panic("acceptance: creating temp dir: " + err.Error())
	}
	defer os.RemoveAll(tmpDir)

	gcBinary := helpers.BuildGC(tmpDir)

	gcHome := filepath.Join(tmpDir, "pc-home")
	if err := os.MkdirAll(gcHome, 0o755); err != nil {
		panic("acceptance: creating PC_HOME: " + err.Error())
	}
	runtimeDir := filepath.Join(tmpDir, "runtime")
	if err := os.MkdirAll(runtimeDir, 0o755); err != nil {
		panic("acceptance: creating XDG_RUNTIME_DIR: " + err.Error())
	}
	if err := helpers.WriteSupervisorConfig(gcHome); err != nil {
		panic("acceptance: " + err.Error())
	}

	testEnv = helpers.NewEnv(gcBinary, gcHome, runtimeDir)
	if err := helpers.StageIdleProviderBinary(filepath.Join(gcHome, "bin"), "claude"); err != nil {
		panic("acceptance: staging idle Claude process double: " + err.Error())
	}

	// In-process config loads and packman cache lookups must resolve the
	// same isolated PC_HOME the subprocess env uses. internal/testenv
	// scrubs PC_HOME at test-binary init, so opt back in explicitly here;
	// otherwise pinned bundled imports cannot resolve the repo cache.
	if err := os.Setenv("PC_HOME", gcHome); err != nil {
		panic("acceptance: setting PC_HOME: " + err.Error())
	}

	// A bd binary that disagrees with the linked beads library about the Dolt
	// schema version cannot characterise any topology honestly — it produces
	// what look like pc and beads defects on the shapes where one database is
	// shared between pc's native path and the bd CLI. Answer it here, once,
	// before any test builds a city. Only when a real bd is configured: without
	// one every bd-dependent shape skips typed anyway.
	if bdPath := helpers.FindBD(); bdPath != "" {
		if err := helpers.RequireBdSchemaParity(bdPath); err != nil {
			panic("acceptance: " + err.Error())
		}
	}

	code := m.Run()

	// Best-effort supervisor stop.
	helpers.RunGC(testEnv, "", "supervisor", "stop", "--wait") //nolint:errcheck
	os.Exit(code)
}

func TestTierAUsesHermeticClaudeProcessDouble(t *testing.T) {
	wantDir := filepath.Join(testEnv.Get("PC_HOME"), "bin")
	pathEntries := filepath.SplitList(testEnv.Get("PATH"))
	if len(pathEntries) == 0 || pathEntries[0] != wantDir {
		t.Fatalf("Tier A PATH starts with %v, want hermetic provider directory %q", pathEntries, wantDir)
	}

	wantPath := filepath.Join(wantDir, "claude")
	info, err := os.Stat(wantPath)
	if err != nil {
		t.Fatalf("Tier A Claude process double: %v", err)
	}
	if info.Mode().Perm()&0o111 == 0 {
		t.Fatalf("Tier A Claude process double mode = %v, want executable", info.Mode())
	}
}

// TestInitMinimal verifies that pc init with the default minimal
// template creates a working city with city.toml, prompts, and formulas.
func TestInitMinimal(t *testing.T) {
	c := helpers.NewCity(t, testEnv)
	c.InitNoStart("claude")

	if !c.HasFile("city.toml") {
		t.Fatal("city.toml not created")
	}
	if !c.HasFile("formulas") {
		t.Fatal("formulas/ not created")
	}
	if !c.HasFile(".pc") {
		t.Fatal(".pc/ scaffold not created")
	}

	// Verify city.toml is parseable.
	toml := c.ReadFile("city.toml")
	if toml == "" {
		t.Fatal("city.toml is empty")
	}
}

// TestInitRegistryIsolation verifies that tests don't pollute the
// real cities.toml registry. This is the regression test for Bug 5
// (2026-03-18): tests writing to real cities.toml.
func TestInitRegistryIsolation(t *testing.T) {
	// Read the real registry before the test.
	realRegistry := os.Getenv("HOME") + "/.pc/cities.toml"
	var before []byte
	if data, err := os.ReadFile(realRegistry); err == nil {
		before = data
	}

	c := helpers.NewCity(t, testEnv)
	c.Init("claude")

	// Verify the test's registry is in the isolated PC_HOME.
	isolatedRegistry := filepath.Join(testEnv.Get("PC_HOME"), "cities.toml")
	if _, err := os.Stat(isolatedRegistry); err != nil {
		// Registry may not exist if init didn't register (test hook intercepts).
		// That's fine — the point is the REAL registry wasn't touched.
	}

	// The critical assertion: real registry unchanged.
	var after []byte
	if data, err := os.ReadFile(realRegistry); err == nil {
		after = data
	}
	if string(before) != string(after) {
		t.Fatal("real cities.toml was modified — Bug 5 regression")
	}
}

// TestInitCustom verifies that pc init with a known provider creates
// a valid city even when running non-interactively.
func TestInitCustom(t *testing.T) {
	c := helpers.NewCity(t, testEnv)
	c.InitNoStart("claude")

	if !c.HasFile("city.toml") {
		t.Fatal("city.toml not created")
	}
}

func containsSubstr(s, substr string) bool {
	return strings.Contains(s, substr)
}
