package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/honki12345/plasma-city/internal/beads"
	"github.com/honki12345/plasma-city/internal/config"
	"github.com/honki12345/plasma-city/internal/fsys"
	"github.com/honki12345/plasma-city/internal/testutil"
)

// `pc rig add --no-beads` registers the repository with beads = "city" and
// leaves the repository untouched: no .beads/, no .gitignore.
func TestDoRigAdd_NoBeadsLeavesRepositoryUntouched(t *testing.T) {
	cityPath := t.TempDir()
	writeSchema2RigCity(t, cityPath, "test-city", "[workspace]\n", "")

	rigPath := filepath.Join(t.TempDir(), "company-repo")
	mustGit(t, "", "-c", "init.defaultBranch=main", "init", rigPath)
	if err := os.WriteFile(filepath.Join(rigPath, "README.md"), []byte("x\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	mustGit(t, rigPath, "add", ".")
	mustGit(t, rigPath, "-c", "commit.gpgsign=false", "commit", "-m", "init")

	t.Setenv("PC_DOLT", "skip")
	t.Setenv("PC_BEADS", "bd")

	var stdout, stderr bytes.Buffer
	code := doRigAdd(fsys.OSFS{}, cityPath, rigPath, nil, "", "", "", false, false, &stdout, &stderr, withNoBeads(true))
	if code != 0 {
		t.Fatalf("doRigAdd --no-beads returned %d, stderr: %s", code, stderr.String())
	}
	if !strings.Contains(stdout.String(), "Beads: city store") {
		t.Errorf("stdout missing city-store line:\n%s", stdout.String())
	}
	for _, name := range []string{".beads", ".gitignore"} {
		if _, err := os.Stat(filepath.Join(rigPath, name)); !os.IsNotExist(err) {
			t.Errorf("%s created inside the repository (stat err=%v)", name, err)
		}
	}
	if out := mustGitOutput(t, rigPath, "status", "--porcelain"); strings.TrimSpace(out) != "" {
		t.Errorf("repository not clean after --no-beads add:\n%s", out)
	}
	data, err := os.ReadFile(filepath.Join(cityPath, "city.toml"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(data), `beads = "city"`) {
		t.Errorf("city.toml missing beads = \"city\":\n%s", data)
	}
}

func TestDoRigAdd_NoBeadsRejectsAdopt(t *testing.T) {
	cityPath := t.TempDir()
	writeSchema2RigCity(t, cityPath, "test-city", "[workspace]\n", "")
	rigPath := filepath.Join(t.TempDir(), "r")
	if err := os.MkdirAll(rigPath, 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PC_DOLT", "skip")
	var stdout, stderr bytes.Buffer
	// --adopt needs .beads/metadata.json, so the stat preflight may answer
	// first; either refusal is acceptable, but the add must fail.
	if code := doRigAdd(fsys.OSFS{}, cityPath, rigPath, nil, "", "", "", false, true, &stdout, &stderr, withNoBeads(true)); code == 0 {
		t.Fatalf("--no-beads --adopt succeeded; stdout=%s", stdout.String())
	}
}

func TestStoreOwningRigsSkipsCityBeadsRigs(t *testing.T) {
	rigs := []config.Rig{
		{Name: "a", Path: "/a"},
		{Name: "b", Path: "/b", Beads: "city"},
		{Name: "c", Path: "/c", Beads: "CITY"},
	}
	got := storeOwningRigs(rigs)
	if len(got) != 1 || got[0].Name != "a" {
		t.Fatalf("storeOwningRigs = %+v, want only a", got)
	}
	if rigOwnsBeadStore(rigs[1]) || !rigOwnsBeadStore(rigs[0]) || rigOwnsBeadStore(config.Rig{Name: "x"}) {
		t.Fatal("rigOwnsBeadStore misclassifies")
	}
}

func TestCollectRigRoutesSkipsCityBeadsRigs(t *testing.T) {
	cfg := &config.City{
		Workspace: config.Workspace{Name: "c", Prefix: "ci"},
		Rigs: []config.Rig{
			{Name: "owned", Path: "/owned"},
			{Name: "shared", Path: "/shared", Beads: config.RigBeadsCity},
		},
	}
	routes := collectRigRoutes("/city", cfg)
	if len(routes) != 2 {
		t.Fatalf("routes = %+v, want HQ + owned only", routes)
	}
	for _, r := range routes {
		if r.AbsDir == "/shared" {
			t.Fatalf("beads=city rig got a route: %+v", r)
		}
	}
}

// A Dir-scoped agent of a beads="city" rig reads demand from the city store
// instead of reporting its (absent) rig store unavailable.
func TestDefaultScaleCheckTargetForCityBeadsRigUsesCityStore(t *testing.T) {
	cfg := &config.City{
		Rigs:   []config.Rig{{Name: "repo", Path: t.TempDir(), Beads: config.RigBeadsCity}},
		Agents: []config.Agent{{Name: "worker", Dir: "repo"}},
	}
	city := beads.NewMemStore()
	target := defaultScaleCheckTargetForAgent(t.TempDir(), cfg, &cfg.Agents[0], city, map[string]beads.Store{})
	if target.err != nil || target.store != city || target.storeKey != "city" {
		t.Fatalf("target = %+v, want city store without error", target)
	}
}

func mustGitOutput(t *testing.T, dir string, args ...string) string {
	t.Helper()
	return testutil.RunGit(t, dir, args...)
}
