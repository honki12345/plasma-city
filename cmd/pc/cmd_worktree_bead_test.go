package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/honki12345/plasma-city/internal/beadmeta"
	"github.com/honki12345/plasma-city/internal/beads"
	"github.com/honki12345/plasma-city/internal/config"
)

func worktreeBeadFixture(t *testing.T) (worktreeBeadDeps, string) {
	t.Helper()
	cityPath, rigRoot := initReapRig(t)
	if err := os.MkdirAll(cityPath, 0o755); err != nil {
		t.Fatal(err)
	}
	cfg := &config.City{
		Workspace: config.Workspace{Name: "c", Prefix: "ga"},
		Rigs:      []config.Rig{{Name: "repo-a", Path: rigRoot, Beads: config.RigBeadsCity, DefaultBranch: "main"}},
	}
	store := beads.NewMemStoreFrom(1, []beads.Bead{
		{ID: "ga-w1", Status: "in_progress", Metadata: map[string]string{"repo": "repo-a"}},
		{ID: "ga-w2", Status: "open"},
		{ID: "ga-w3", Status: "open", Metadata: map[string]string{"repo": "nope"}},
	}, nil)
	return worktreeBeadDeps{cityPath: cityPath, cfg: cfg, store: store}, rigRoot
}

// The bead's repo value picks the rig; the worktree lands at
// .pc/worktrees/<repo>/<bead>, the bead is stamped with work_dir and
// pc.work_branch, and a second call reuses it.
func TestWorktreeBead_CreatesPerBeadWorktreeFromRepoMetadata(t *testing.T) {
	d, rigRoot := worktreeBeadFixture(t)
	var stdout, stderr bytes.Buffer
	if code := runWorktreeBeadWith(d, "ga-w1", worktreeBeadOpts{}, &stdout, &stderr); code != 0 {
		t.Fatalf("exit %d: %s", code, stderr.String())
	}
	want := filepath.Join(d.cityPath, ".pc", "worktrees", "repo-a", "ga-w1")
	got := strings.TrimSpace(stdout.String())
	if !samePath(got, want) {
		t.Fatalf("path = %q, want %q", got, want)
	}
	if branch := strings.TrimSpace(mustGitOutput(t, got, "branch", "--show-current")); branch != "ga-w1" {
		t.Fatalf("branch = %q, want ga-w1", branch)
	}
	common := strings.TrimSpace(mustGitOutput(t, got, "rev-parse", "--path-format=absolute", "--git-common-dir"))
	if !samePath(common, filepath.Join(rigRoot, ".git")) {
		t.Fatalf("worktree belongs to %q, want the rig repository", common)
	}
	b, err := d.store.Get("ga-w1")
	if err != nil {
		t.Fatal(err)
	}
	if !samePath(b.Metadata[beadmeta.LegacyWorkDirMetadataKey], want) || b.Metadata[beadmeta.WorkBranchMetadataKey] != "ga-w1" {
		t.Fatalf("bead metadata = %v", b.Metadata)
	}

	stdout.Reset()
	stderr.Reset()
	if code := runWorktreeBeadWith(d, "ga-w1", worktreeBeadOpts{}, &stdout, &stderr); code != 0 {
		t.Fatalf("second call exit %d: %s", code, stderr.String())
	}
	if strings.Contains(stderr.String(), "created") {
		t.Fatalf("second call created again: %s", stderr.String())
	}
}

func TestWorktreeBead_RepoFlagAndErrors(t *testing.T) {
	d, _ := worktreeBeadFixture(t)
	var stdout, stderr bytes.Buffer
	if code := runWorktreeBeadWith(d, "ga-w2", worktreeBeadOpts{}, &stdout, &stderr); code == 0 || !strings.Contains(stderr.String(), "no \"repo\" metadata") {
		t.Fatalf("missing repo: exit %d stderr %q", code, stderr.String())
	}
	stderr.Reset()
	if code := runWorktreeBeadWith(d, "ga-w3", worktreeBeadOpts{}, &stdout, &stderr); code == 0 || !strings.Contains(stderr.String(), "not a configured rig") {
		t.Fatalf("unknown repo: exit %d stderr %q", code, stderr.String())
	}
	stderr.Reset()
	stdout.Reset()
	if code := runWorktreeBeadWith(d, "ga-w2", worktreeBeadOpts{Repo: "repo-a", Branch: "fix/w2"}, &stdout, &stderr); code != 0 {
		t.Fatalf("--repo: exit %d stderr %q", code, stderr.String())
	}
	b, _ := d.store.Get("ga-w2")
	if b.Metadata["repo"] != "repo-a" || b.Metadata[beadmeta.WorkBranchMetadataKey] != "fix/w2" {
		t.Fatalf("metadata = %v", b.Metadata)
	}
	stderr.Reset()
	if code := runWorktreeBeadWith(d, "../x", worktreeBeadOpts{Repo: "repo-a"}, &stdout, &stderr); code == 0 {
		t.Fatal("path-like bead ID accepted")
	}
}
