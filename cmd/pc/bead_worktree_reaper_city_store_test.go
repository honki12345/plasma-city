package main

import (
	"bytes"
	"os"
	"strings"
	"testing"

	"github.com/honki12345/plasma-city/internal/beadmeta"
	"github.com/honki12345/plasma-city/internal/beads"
	"github.com/honki12345/plasma-city/internal/config"
	"github.com/honki12345/plasma-city/internal/events"
)

// A per-bead worktree under .pc/worktrees/<rig>/ whose bead lives in the CITY
// store (repository work tracked city-wide) is reaped once that bead closes,
// even though the rig store has never heard of it.
func TestReapClosedBeadWorktrees_FindsCityStoreBead(t *testing.T) {
	cityPath, rigRoot := initReapRig(t)
	wt := addClosedWorktree(t, rigRoot, cityPath, "builder", "ga-city01")
	rigStore := beads.NewMemStoreFrom(1, nil, nil)
	cityStore := beads.NewMemStoreFrom(1, []beads.Bead{{ID: "ga-city01", Status: "closed"}}, nil)
	injectLiveness(t, liveWorktreeState{scanned: true})

	var stderr bytes.Buffer
	report := reapClosedBeadWorktrees(cityPath, reapTestConfig(rigRoot), map[string]beads.Store{reapTestRigName: rigStore}, cityStore, nil, false, events.Discard, nil, &stderr)

	if len(report.Reaped) != 1 || report.Reaped[0].BeadID != "ga-city01" {
		t.Fatalf("Reaped = %+v, want ga-city01 found via the city store\nstderr:\n%s", report.Reaped, stderr.String())
	}
	if _, err := os.Stat(wt); !os.IsNotExist(err) {
		t.Fatalf("worktree %s still present (stat err=%v)", wt, err)
	}
}

// Without a city store the old rig-only behavior is unchanged: a bead the rig
// store does not know is skipped.
func TestReapClosedBeadWorktrees_CityStoreBeadSkippedWithoutCityStore(t *testing.T) {
	cityPath, rigRoot := initReapRig(t)
	wt := addClosedWorktree(t, rigRoot, cityPath, "builder", "ga-city02")
	rigStore := beads.NewMemStoreFrom(1, nil, nil)
	injectLiveness(t, liveWorktreeState{scanned: true})

	report := reapClosedBeadWorktrees(cityPath, reapTestConfig(rigRoot), map[string]beads.Store{reapTestRigName: rigStore}, nil, nil, false, events.Discard, nil, nil)

	if len(report.Reaped) != 0 {
		t.Fatalf("Reaped = %+v, want none without a city store", report.Reaped)
	}
	if _, err := os.Stat(wt); err != nil {
		t.Fatalf("worktree removed: %v", err)
	}
}

// The borrow-veto consults the city store as well: an open CITY bead whose
// work_dir names the worktree protects it, even when the closed owner is a rig
// bead.
func TestReapClosedBeadWorktrees_CityStoreBorrowVeto(t *testing.T) {
	cityPath, rigRoot := initReapRig(t)
	wt := addClosedWorktree(t, rigRoot, cityPath, "builder", "ga-owner03")
	rigStore := beads.NewMemStoreFrom(1, []beads.Bead{{ID: "ga-owner03", Status: "closed"}}, nil)
	cityStore := beads.NewMemStoreFrom(1, []beads.Bead{
		{ID: "ga-borrow03", Status: "open", Metadata: map[string]string{beadmeta.LegacyWorkDirMetadataKey: wt}},
	}, nil)
	injectLiveness(t, liveWorktreeState{scanned: true})

	report := reapClosedBeadWorktrees(cityPath, reapTestConfig(rigRoot), map[string]beads.Store{reapTestRigName: rigStore}, cityStore, nil, false, events.Discard, nil, nil)

	if len(report.Reaped) != 0 {
		t.Fatalf("Reaped = %+v, want none while an open city bead borrows the path", report.Reaped)
	}
	if len(report.Protected) != 1 || !strings.Contains(report.Protected[0].Reason, "ga-borrow03") {
		t.Fatalf("Protected = %+v, want a borrow-veto naming ga-borrow03", report.Protected)
	}
	if _, err := os.Stat(wt); err != nil {
		t.Fatalf("borrowed worktree removed: %v", err)
	}
}

// A beads="city" rig has no store of its own; the reaper still scans its
// worktree subtree, using the city store for the bead lookup.
func TestReapClosedBeadWorktrees_CityBeadsRigWithoutRigStore(t *testing.T) {
	cityPath, rigRoot := initReapRig(t)
	wt := addClosedWorktree(t, rigRoot, cityPath, "builder", "ga-city04")
	cfg := reapTestConfig(rigRoot)
	cfg.Rigs[0].Beads = config.RigBeadsCity
	cityStore := beads.NewMemStoreFrom(1, []beads.Bead{{ID: "ga-city04", Status: "closed"}}, nil)
	injectLiveness(t, liveWorktreeState{scanned: true})

	report := reapClosedBeadWorktrees(cityPath, cfg, map[string]beads.Store{}, cityStore, nil, false, events.Discard, nil, nil)

	if len(report.Reaped) != 1 || report.Reaped[0].BeadID != "ga-city04" {
		t.Fatalf("Reaped = %+v, want ga-city04", report.Reaped)
	}
	if _, err := os.Stat(wt); !os.IsNotExist(err) {
		t.Fatalf("worktree %s still present (stat err=%v)", wt, err)
	}
}

// A dirty worktree of a closed city bead is still protected.
func TestReapClosedBeadWorktrees_CityStoreBeadDirtyProtected(t *testing.T) {
	cityPath, rigRoot := initReapRig(t)
	wt := addClosedWorktree(t, rigRoot, cityPath, "builder", "ga-city05")
	if err := os.WriteFile(wt+"/untracked.txt", []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	cityStore := beads.NewMemStoreFrom(1, []beads.Bead{{ID: "ga-city05", Status: "closed"}}, nil)
	injectLiveness(t, liveWorktreeState{scanned: true})

	report := reapClosedBeadWorktrees(cityPath, reapTestConfig(rigRoot), map[string]beads.Store{reapTestRigName: beads.NewMemStoreFrom(1, nil, nil)}, cityStore, nil, false, events.Discard, nil, nil)

	if len(report.Reaped) != 0 || len(report.Protected) != 1 || !strings.Contains(report.Protected[0].Reason, "uncommitted=true") {
		t.Fatalf("report = %+v, want the dirty tree protected", report)
	}
}
