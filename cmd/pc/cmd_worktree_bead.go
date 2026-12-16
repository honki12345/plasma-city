package main

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/honki12345/plasma-city/internal/beadmeta"
	"github.com/honki12345/plasma-city/internal/beads"
	"github.com/honki12345/plasma-city/internal/config"
	"github.com/honki12345/plasma-city/internal/git"
	"github.com/honki12345/plasma-city/internal/worktree"
	"github.com/spf13/cobra"
)

// BeadRepoMetadataKey names the repository (a configured rig) a work bead
// targets. A city with several repositories keeps its beads in one store and
// tells them apart by this value; `pc worktree bead` resolves it to the rig's
// path.
const BeadRepoMetadataKey = "repo"

// worktreeBeadOpts carries the flag values for `pc worktree bead`.
type worktreeBeadOpts struct {
	Repo   string
	Branch string
	Base   string
}

// worktreeBeadResult is the outcome of ensuring a bead's worktree.
type worktreeBeadResult struct {
	BeadID   string
	Repo     string
	RepoPath string
	Path     string
	Branch   string
	Base     string
	Head     string
	Created  bool
}

func newWorktreeBeadCmd(stdout, stderr io.Writer) *cobra.Command {
	var opts worktreeBeadOpts
	cmd := &cobra.Command{
		Use:   "bead <bead-id>",
		Short: "Ensure the per-bead worktree for a bead's repository and print its path",
		Long: `Ensure the per-bead worktree for a bead's repository and print its path.

The bead's "repo" metadata (or --repo) names a configured rig. The worktree is
created from that rig's repository at

  <city>/.pc/worktrees/<repo>/<bead-id>

on branch --branch (default: <bead-id>), cut from --base (default: the rig's
default_branch, else the repository's current HEAD). An existing worktree at
that path is reused. The bead is stamped with work_dir and pc.work_branch so
the next session for it starts in the worktree, and the closed-bead reaper
removes it after the bead closes (all safety gates still apply).

Use it as the first step of a worker after it claims a bead:

  cd "$(pc worktree bead "$BEAD")"

Rigs registered with --no-beads (beads = "city") are the intended targets:
the bead lives in the city store and only the repository is per-rig.`,
		Args: cobra.ExactArgs(1),
		RunE: func(_ *cobra.Command, args []string) error {
			if runWorktreeBead(args[0], opts, stdout, stderr) != 0 {
				return errExit
			}
			return nil
		},
	}
	cmd.Flags().StringVar(&opts.Repo, "repo", "", "rig name to use instead of the bead's \"repo\" metadata")
	cmd.Flags().StringVar(&opts.Branch, "branch", "", "branch to check out (default: the bead ID)")
	cmd.Flags().StringVar(&opts.Base, "base", "", "base ref for a new branch (default: rig default_branch, else HEAD)")
	return cmd
}

// worktreeBeadDeps are the seams runWorktreeBeadWith needs; tests replace them.
type worktreeBeadDeps struct {
	cityPath string
	cfg      *config.City
	store    beads.Store
}

func runWorktreeBead(beadID string, opts worktreeBeadOpts, stdout, stderr io.Writer) int {
	store, cityPath, code := openCityStoreWithPath(stderr, "pc worktree bead")
	if code != 0 {
		return code
	}
	cfg, err := loadCityConfig(cityPath, stderr)
	if err != nil {
		fmt.Fprintf(stderr, "pc worktree bead: loading config: %v\n", err) //nolint:errcheck
		return 1
	}
	resolveRigPaths(cityPath, cfg.Rigs)
	return runWorktreeBeadWith(worktreeBeadDeps{cityPath: cityPath, cfg: cfg, store: store}, beadID, opts, stdout, stderr)
}

func runWorktreeBeadWith(d worktreeBeadDeps, beadID string, opts worktreeBeadOpts, stdout, stderr io.Writer) int {
	res, err := ensureBeadWorktree(d, beadID, opts)
	if err != nil {
		fmt.Fprintf(stderr, "pc worktree bead: %v\n", err) //nolint:errcheck
		return 1
	}
	if res.Created {
		fmt.Fprintf(stderr, "pc worktree bead: created %s (repo %s, branch %s from %s)\n", res.Path, res.Repo, res.Branch, res.Base) //nolint:errcheck
	}
	fmt.Fprintln(stdout, res.Path) //nolint:errcheck
	return 0
}

func ensureBeadWorktree(d worktreeBeadDeps, beadID string, opts worktreeBeadOpts) (worktreeBeadResult, error) {
	beadID = strings.TrimSpace(beadID)
	if beadID == "" {
		return worktreeBeadResult{}, fmt.Errorf("missing bead ID")
	}
	if strings.ContainsAny(beadID, `/\`) || beadID == "." || beadID == ".." {
		return worktreeBeadResult{}, fmt.Errorf("bead ID %q cannot name a directory", beadID)
	}
	bead, err := d.store.Get(beadID)
	if err != nil {
		return worktreeBeadResult{}, fmt.Errorf("reading bead %s: %w", beadID, err)
	}
	repo := strings.TrimSpace(opts.Repo)
	if repo == "" {
		repo = strings.TrimSpace(bead.Metadata[BeadRepoMetadataKey])
	}
	if repo == "" {
		return worktreeBeadResult{}, fmt.Errorf("bead %s has no %q metadata (set it, or pass --repo)", beadID, BeadRepoMetadataKey)
	}
	var rig *config.Rig
	for i := range d.cfg.Rigs {
		if d.cfg.Rigs[i].Name == repo {
			rig = &d.cfg.Rigs[i]
			break
		}
	}
	if rig == nil {
		return worktreeBeadResult{}, fmt.Errorf("repo %q is not a configured rig (register it with `pc rig add --no-beads <path> --name %s`)", repo, repo)
	}
	repoPath := strings.TrimSpace(rig.Path)
	if repoPath == "" {
		return worktreeBeadResult{}, fmt.Errorf("rig %q has no path bound on this machine", repo)
	}
	if !filepath.IsAbs(repoPath) {
		repoPath = filepath.Join(d.cityPath, repoPath)
	}

	path := filepath.Join(d.cityPath, ".pc", "worktrees", repo, beadID)
	branch := strings.TrimSpace(opts.Branch)
	if branch == "" {
		branch = strings.TrimSpace(bead.Metadata[beadmeta.WorkBranchMetadataKey])
	}
	if branch == "" {
		branch = beadID
	}
	base := strings.TrimSpace(opts.Base)
	if base == "" {
		base = rig.EffectiveDefaultBranch()
	}
	if base == "" {
		base = "HEAD"
	}

	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return worktreeBeadResult{}, fmt.Errorf("creating %s: %w", filepath.Dir(path), err)
	}
	// Unmanaged spec: worktree.Ensure creates (or verifies) the worktree with
	// the branch attached and rolls back a failed create. The bead/rig binding
	// is published on the bead below rather than as managed provenance, so
	// the pool's managed-worktree evidence path is not engaged.
	rep, err := worktree.Ensure(worktree.Spec{RepoDir: repoPath, Path: path, Branch: branch, Base: base})
	if err != nil {
		return worktreeBeadResult{}, err
	}

	patch := map[string]string{}
	if strings.TrimSpace(bead.Metadata[beadmeta.LegacyWorkDirMetadataKey]) != rep.Path {
		patch[beadmeta.LegacyWorkDirMetadataKey] = rep.Path
	}
	if strings.TrimSpace(bead.Metadata[beadmeta.WorkBranchMetadataKey]) != branch {
		patch[beadmeta.WorkBranchMetadataKey] = branch
	}
	if strings.TrimSpace(bead.Metadata[BeadRepoMetadataKey]) == "" {
		patch[BeadRepoMetadataKey] = repo
	}
	// The canonical pc.work_dir mirror must not disagree with work_dir:
	// worktreeSpecForBead refuses a bead whose two keys conflict.
	if cur := strings.TrimSpace(bead.Metadata[beadmeta.WorkDirMetadataKey]); cur != "" && cur != rep.Path {
		patch[beadmeta.WorkDirMetadataKey] = rep.Path
	}
	if len(patch) > 0 {
		if err := d.store.SetMetadataBatch(beadID, patch); err != nil {
			return worktreeBeadResult{}, fmt.Errorf("stamping %s: %w", beadID, err)
		}
	}

	head := rep.Head
	if head == "" {
		head, _ = git.New(rep.Path).RevParseVerifyCommit("HEAD")
	}
	return worktreeBeadResult{
		BeadID:   beadID,
		Repo:     repo,
		RepoPath: repoPath,
		Path:     rep.Path,
		Branch:   branch,
		Base:     base,
		Head:     head,
		Created:  rep.Created,
	}, nil
}
