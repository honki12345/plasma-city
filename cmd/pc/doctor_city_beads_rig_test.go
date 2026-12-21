package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/honki12345/plasma-city/internal/beads"
	"github.com/honki12345/plasma-city/internal/config"
	"github.com/honki12345/plasma-city/internal/doctor"
)

// A beads = "city" rig owns no store: its work lives in the city store. The
// doctor's per-scope store checks used to open a store at the repository
// anyway, which found no .beads, logged native_store_unavailable once per rig
// and reported the rig as a skipped scope on every check. They must open the
// city store and each store-owning rig, and never the city-beads repository.
func TestDoctorScopeChecksSkipCityBeadsRigs(t *testing.T) {
	cityPath := t.TempDir()
	cityBeadsRig := filepath.Join(t.TempDir(), "company-repo")
	ownStoreRig := filepath.Join(t.TempDir(), "own-store")
	cfg := &config.City{Rigs: []config.Rig{
		{Name: "company-repo", Path: cityBeadsRig, Beads: config.RigBeadsCity},
		{Name: "own-store", Path: ownStoreRig},
	}}

	checks := map[string]func(*config.City, string, func(string) (beads.Store, error)) doctor.Check{
		"census-owner-liveness": func(c *config.City, p string, f func(string) (beads.Store, error)) doctor.Check {
			return newCensusOwnerLivenessCheck(c, p, f)
		},
		"executor-identity-residue": func(c *config.City, p string, f func(string) (beads.Store, error)) doctor.Check {
			return newExecutorIdentityResidueCheck(c, p, f)
		},
		"hold-label-routed-to": func(c *config.City, p string, f func(string) (beads.Store, error)) doctor.Check {
			return newHoldLabelRoutedToCheck(c, p, f)
		},
		"pool-idle-routed-work": func(c *config.City, p string, f func(string) (beads.Store, error)) doctor.Check {
			return newPoolIdleRoutedWorkCheck(c, p, f)
		},
		"route-recovery-quarantine": func(c *config.City, p string, f func(string) (beads.Store, error)) doctor.Check {
			return newRouteRecoveryQuarantineCheck(c, p, f)
		},
		"run-target-routed-to-backfill": func(c *config.City, p string, f func(string) (beads.Store, error)) doctor.Check {
			return newRunTargetRoutedToBackfillCheck(c, p, f)
		},
		"work-option-metadata-migration": func(c *config.City, p string, f func(string) (beads.Store, error)) doctor.Check {
			return newWorkOptionMetadataMigrationCheck(c, p, f)
		},
	}

	for name, build := range checks {
		t.Run(name, func(t *testing.T) {
			var mu sync.Mutex
			opened := map[string]int{}
			newStore := func(path string) (beads.Store, error) {
				mu.Lock()
				opened[path]++
				mu.Unlock()
				return beads.NewMemStore(), nil
			}
			check := build(cfg, cityPath, newStore)
			result := check.Run(&doctor.CheckContext{CityPath: cityPath})
			if result == nil {
				t.Fatal("Run returned nil")
			}
			if n := opened[cityBeadsRig]; n != 0 {
				t.Fatalf("opened a store at the beads=\"city\" repository %d time(s); opened=%v", n, opened)
			}
			if name == "census-owner-liveness" {
				// Opens a store only for a scope that carries a census ledger,
				// which none of these do.
				return
			}
			if opened[cityPath] == 0 {
				t.Fatalf("did not open the city store; opened=%v", opened)
			}
			if opened[ownStoreRig] == 0 {
				t.Fatalf("did not open the store-owning rig; opened=%v", opened)
			}
		})
	}
}

// migrate-proxied moves the city's store; a beads = "city" rig has none of its
// own, so it is not a scope to migrate (it used to be reported as "failed:
// no .beads/metadata.json" on every run, making the rollback look broken).
func TestPlanMigrateProxiedScopesSkipsCityBeadsRigs(t *testing.T) {
	city := t.TempDir()
	repo := filepath.Join(t.TempDir(), "company-repo")
	if err := os.MkdirAll(repo, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(city, ".pc"), 0o755); err != nil {
		t.Fatal(err)
	}
	toml := fmt.Sprintf("[workspace]\nname = \"test-city\"\n\n[[rigs]]\nname = \"company-repo\"\npath = %q\nbeads = \"city\"\n", repo)
	if err := os.WriteFile(filepath.Join(city, "city.toml"), []byte(toml), 0o644); err != nil {
		t.Fatal(err)
	}

	scopes, err := planMigrateProxiedScopes(city, nil)
	if err != nil {
		t.Fatalf("planMigrateProxiedScopes() error = %v", err)
	}
	if len(scopes) != 1 || !scopes[0].IsCity {
		t.Fatalf("scopes = %+v, want only the city", scopes)
	}

	if _, err := planMigrateProxiedScopes(city, []string{"company-repo"}); err == nil || !strings.Contains(err.Error(), "city store") {
		t.Fatalf("selecting the beads=\"city\" rig: error = %v, want a refusal naming the city store", err)
	}
}
