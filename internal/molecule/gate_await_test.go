package molecule

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/honki12345/plasma-city/internal/beads"
	"github.com/honki12345/plasma-city/internal/formula"
)

// 결함 2 (stage-flowtest): a formula `[steps.gate] type = "human"` compiled
// to a gate bead with await_type = null, so the core pack's human-gate
// notify/re-nudge orders (which key on await_type == "human") never saw it and
// the dashboard could not tell it was waiting on a person. The gate's
// {type, id, timeout} must land on the gate bead's await columns, matching
// `bd gate create --type=human`.

const gateAwaitFormula = `formula = "gate-await"

[requires]
formula_compiler = ">=2.0.0"

[vars.approval]
default = "dev-merge-approval"

[[steps]]
id = "build"
title = "Build"

[[steps]]
id = "merge"
title = "Merge"
needs = ["build"]

[steps.gate]
type = "human"
id = "{{approval}}"
timeout = "2h"
`

func compileGateAwaitRecipe(t *testing.T) *formula.Recipe {
	t.Helper()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "gate-await.toml"), []byte(gateAwaitFormula), 0o600); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}
	recipe, err := formula.Compile(context.Background(), "gate-await", []string{dir}, nil)
	if err != nil {
		t.Fatalf("Compile: %v", err)
	}
	return recipe
}

func gateStepID(t *testing.T, recipe *formula.Recipe) string {
	t.Helper()
	for _, step := range recipe.Steps {
		if step.Gate != nil {
			return step.ID
		}
	}
	t.Fatalf("compiled recipe has no gate step: %+v", recipe.Steps)
	return ""
}

func TestStepToBeadCarriesGateAwaitFields(t *testing.T) {
	t.Parallel()
	recipe := compileGateAwaitRecipe(t)
	id := gateStepID(t, recipe)
	for _, step := range recipe.Steps {
		b := stepToBead(step, map[string]string{"approval": "dev-merge-approval"}, nil)
		if step.ID != id {
			if b.AwaitType != "" || b.AwaitID != "" || b.Timeout != "" {
				t.Errorf("non-gate step %q got await fields %q/%q/%q", step.ID, b.AwaitType, b.AwaitID, b.Timeout)
			}
			continue
		}
		if b.Type != "gate" || b.AwaitType != "human" || b.AwaitID != "dev-merge-approval" || b.Timeout != "2h" {
			t.Fatalf("gate bead = type %q await %q/%q timeout %q, want gate human/dev-merge-approval 2h", b.Type, b.AwaitType, b.AwaitID, b.Timeout)
		}
	}
}

func TestGraphApplyPlanCarriesGateAwaitFields(t *testing.T) {
	t.Parallel()
	recipe := compileGateAwaitRecipe(t)
	plan, _, _, err := buildRecipeApplyPlan(recipe, Options{})
	if err != nil {
		t.Fatalf("buildRecipeApplyPlan: %v", err)
	}
	id := gateStepID(t, recipe)
	found := false
	for _, node := range plan.Nodes {
		if node.Key != id {
			continue
		}
		found = true
		if node.AwaitType != "human" || node.AwaitID != "dev-merge-approval" || node.Timeout != "2h" {
			t.Fatalf("gate node await = %q/%q/%q, want human/dev-merge-approval/2h", node.AwaitType, node.AwaitID, node.Timeout)
		}
	}
	if !found {
		t.Fatalf("plan has no node for gate step %q", id)
	}
}

// TestInstantiateGateAwaitPersists runs the whole instantiate path against the
// in-process stores (Create path on MemStore, graph-apply path on SQLiteStore)
// and reads the gate bead back.
func TestInstantiateGateAwaitPersists(t *testing.T) {
	sqliteStore, err := beads.OpenSQLiteStore(t.TempDir())
	if err != nil {
		t.Fatalf("OpenSQLiteStore: %v", err)
	}
	stores := map[string]beads.Store{
		"memstore": beads.NewMemStore(),
		"sqlite":   sqliteStore,
	}
	for name, store := range stores {
		t.Run(name, func(t *testing.T) {
			recipe := compileGateAwaitRecipe(t)
			result, err := Instantiate(context.Background(), store, recipe, Options{})
			if err != nil {
				t.Fatalf("Instantiate: %v", err)
			}
			gateID := result.IDMapping[gateStepID(t, recipe)]
			if gateID == "" {
				t.Fatalf("no bead id for the gate step; mapping=%v", result.IDMapping)
			}
			got, err := store.Get(gateID)
			if err != nil {
				t.Fatalf("Get(gate): %v", err)
			}
			if got.Type != "gate" || got.AwaitType != "human" || got.AwaitID != "dev-merge-approval" || got.Timeout != "2h0m0s" && got.Timeout != "2h" {
				t.Fatalf("persisted gate = type %q await %q/%q timeout %q, want gate human/dev-merge-approval 2h", got.Type, got.AwaitType, got.AwaitID, got.Timeout)
			}
		})
	}
}
