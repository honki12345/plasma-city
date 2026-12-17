package main

import (
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/honki12345/plasma-city/internal/beads"
	"github.com/honki12345/plasma-city/internal/config"
)

// A beads = "city" rig registers a repository for worktrees only; its beads
// live in the city store. The convoy/workflow sweeps used to treat its
// directory as one more store: on a bd city that scan fails ("no beads
// database found") and the destructive arms refuse the whole operation, which
// is how `pc convoy delete` and `pc workflow delete-source` broke on calabii.

func TestConvoyStoreCandidatesSkipCityBeadsRigs(t *testing.T) {
	cityPath := t.TempDir()
	own := filepath.Join(cityPath, "own")
	shared := filepath.Join(cityPath, "shared")
	cfg := &config.City{Rigs: []config.Rig{
		{Name: "own", Path: own, Prefix: "ow"},
		{Name: "shared", Path: shared, Prefix: "sh", Beads: config.RigBeadsCity},
	}}
	bd := func(string) string { return "bd" }
	for _, id := range []string{"", "sh-1", "ow-1"} {
		got := convoyStoreCandidatesWithProvider(cfg, cityPath, id, bd)
		if slices.Contains(got, shared) {
			t.Fatalf("candidates(%q) = %v, want no beads=\"city\" rig directory", id, got)
		}
		if !slices.Contains(got, cityPath) || !slices.Contains(got, own) {
			t.Fatalf("candidates(%q) = %v, want the city and the store-owning rig", id, got)
		}
	}
}

// setupCityBeadsRigCity writes a file-store city with two beads = "city" rigs
// and returns the city directory and the rig directories.
func setupCityBeadsRigCity(t *testing.T) (string, []string) {
	t.Helper()
	cityDir := t.TempDir()
	var rigDirs []string
	var rigs strings.Builder
	for i := 1; i <= 2; i++ {
		dir := filepath.Join(t.TempDir(), fmt.Sprintf("repo%d", i))
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
		rigDirs = append(rigDirs, dir)
		fmt.Fprintf(&rigs, "\n[[rigs]]\nname = \"repo%d\"\npath = %q\nprefix = \"r%d\"\nbeads = \"city\"\n", i, dir, i)
	}
	toml := "[workspace]\nname = \"test-city\"\n\n[beads]\nprovider = \"file\"\n\n[daemon]\nformula_v2 = true\n" + rigs.String()
	if err := os.WriteFile(filepath.Join(cityDir, "city.toml"), []byte(toml), 0o644); err != nil {
		t.Fatal(err)
	}
	// Scoped file roots: without them a file city is read as one legacy
	// store and the rig candidates are never enumerated.
	if err := ensureScopedFileStoreLayout(cityDir); err != nil {
		t.Fatal(err)
	}
	if err := ensurePersistedScopeLocalFileStore(cityDir); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PC_CITY", cityDir)
	t.Setenv("PC_BEADS", "file")
	t.Setenv("PC_BEADS_SCOPE_ROOT", "")
	prevCityFlag := cityFlag
	cityFlag = ""
	t.Cleanup(func() { cityFlag = prevCityFlag })
	return cityDir, rigDirs
}

func seedCityWorkflow(t *testing.T, cityDir string) (source, root, child beads.Bead) {
	t.Helper()
	store, err := openStoreAtForCity(cityDir, cityDir)
	if err != nil {
		t.Fatalf("openStoreAtForCity: %v", err)
	}
	source, err = store.Create(beads.Bead{Title: "Source", Type: "task", Status: "in_progress"})
	if err != nil {
		t.Fatal(err)
	}
	root, err = store.Create(beads.Bead{Title: "Workflow", Type: "task", Status: "in_progress", Metadata: map[string]string{
		"pc.kind": "workflow", "pc.formula_contract": "graph.v2", "pc.source_bead_id": source.ID,
	}})
	if err != nil {
		t.Fatal(err)
	}
	child, err = store.Create(beads.Bead{Title: "Child", Type: "task", Status: "open", Metadata: map[string]string{
		"pc.root_bead_id": root.ID,
	}})
	if err != nil {
		t.Fatal(err)
	}
	if err := store.SetMetadata(source.ID, "workflow_id", root.ID); err != nil {
		t.Fatal(err)
	}
	return source, root, child
}

func assertClosedInCity(t *testing.T, cityDir string, ids ...string) {
	t.Helper()
	store, err := openStoreAtForCity(cityDir, cityDir)
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range ids {
		b, err := store.Get(id)
		if err != nil {
			t.Fatalf("Get(%s): %v", id, err)
		}
		if b.Status != "closed" {
			t.Fatalf("%s status = %q, want closed", id, b.Status)
		}
	}
}

func assertRigReposUntouched(t *testing.T, rigDirs []string) {
	t.Helper()
	for _, dir := range rigDirs {
		for _, name := range []string{".beads", ".pc"} {
			if _, err := os.Stat(filepath.Join(dir, name)); err == nil {
				t.Fatalf("%s/%s was created; a beads=\"city\" repository must be left untouched", dir, name)
			}
		}
	}
}

func TestCmdWorkflowDeleteSourceWithCityBeadsRigs(t *testing.T) {
	cityDir, rigDirs := setupCityBeadsRigCity(t)
	source, root, child := seedCityWorkflow(t, cityDir)

	var stdout, stderr bytes.Buffer
	if code := cmdWorkflowDeleteSource(source.ID, sourceWorkflowStoreSelector{}, true, false, &stdout, &stderr); code != 0 {
		t.Fatalf("cmdWorkflowDeleteSource = %d; stdout=%s stderr=%s", code, stdout.String(), stderr.String())
	}
	if !strings.Contains(stdout.String(), "result=cleaned") {
		t.Fatalf("stdout = %q, want cleaned", stdout.String())
	}
	if strings.Contains(stderr.String(), "unavailable store") || strings.Contains(stderr.String(), "rig:repo") ||
		strings.Contains(stderr.String(), rigDirs[0]) || strings.Contains(stderr.String(), rigDirs[1]) {
		t.Fatalf("stderr = %q, want no scan of a beads=\"city\" rig", stderr.String())
	}
	assertClosedInCity(t, cityDir, root.ID, child.ID)
	assertRigReposUntouched(t, rigDirs)
}

// TestCmdWorkflowDeleteSourceRigSelectorForCityBeadsRig: selecting a
// beads = "city" rig selects the city store its beads live in.
func TestCmdWorkflowDeleteSourceRigSelectorForCityBeadsRig(t *testing.T) {
	cityDir, rigDirs := setupCityBeadsRigCity(t)
	source, root, _ := seedCityWorkflow(t, cityDir)

	var stdout, stderr bytes.Buffer
	if code := cmdWorkflowDeleteSource(source.ID, sourceWorkflowStoreSelector{storeRef: "rig:repo1"}, true, false, &stdout, &stderr); code != 0 {
		t.Fatalf("cmdWorkflowDeleteSource = %d; stdout=%s stderr=%s", code, stdout.String(), stderr.String())
	}
	assertClosedInCity(t, cityDir, root.ID)
	assertRigReposUntouched(t, rigDirs)
}

// TestCmdWorkflowDeleteWithCityBeadsRigs covers `pc convoy delete --force`
// (and `pc workflow delete`), which run cmdWorkflowDelete.
func TestCmdWorkflowDeleteWithCityBeadsRigs(t *testing.T) {
	cityDir, rigDirs := setupCityBeadsRigCity(t)
	_, root, child := seedCityWorkflow(t, cityDir)

	var stdout, stderr bytes.Buffer
	if code := cmdWorkflowDelete(root.ID, true, false, &stdout, &stderr); code != 0 {
		t.Fatalf("cmdWorkflowDelete = %d; stdout=%s stderr=%s", code, stdout.String(), stderr.String())
	}
	if strings.Contains(stderr.String(), "left untouched") {
		t.Fatalf("stderr = %q, want no refused partial sweep", stderr.String())
	}
	assertClosedInCity(t, cityDir, root.ID, child.ID)
	assertRigReposUntouched(t, rigDirs)
}
