package beads_test

import (
	"context"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/honki12345/plasma-city/internal/beads"
	"github.com/honki12345/plasma-city/internal/testutil"
)

// TestBdStoreCreateStampsGateAwait pins the bd-CLI write path for 결함 2:
// bd create has no await_type flag, so a gate condition is stamped with one
// targeted `bd sql` UPDATE after create, and read back from bd's JSON
// (timeout arrives as integer nanoseconds).
func TestBdStoreCreateStampsGateAwait(t *testing.T) {
	var calls []string
	runner := func(_, name string, args ...string) ([]byte, error) {
		call := name + " " + strings.Join(args, " ")
		calls = append(calls, call)
		switch {
		case name == "bd" && len(args) > 0 && args[0] == "create":
			return []byte(`{"id":"bd-g1","title":"Gate: human approve","status":"open","issue_type":"gate","created_at":"2026-12-16T00:00:00Z"}`), nil
		case name == "bd" && len(args) > 0 && args[0] == "sql":
			return []byte(`{"rows_affected":1}`), nil
		}
		return nil, nil
	}
	store := beads.NewBdStore(t.TempDir(), runner)
	created, err := store.Create(beads.Bead{Title: "Gate: human approve", Type: "gate", AwaitType: "human", AwaitID: "approve", Timeout: "2h"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if created.AwaitType != "human" || created.AwaitID != "approve" || created.Timeout != "2h0m0s" {
		t.Fatalf("created await = %q/%q/%q", created.AwaitType, created.AwaitID, created.Timeout)
	}
	var sql string
	for _, c := range calls {
		if strings.HasPrefix(c, "bd sql") {
			sql = c
		}
	}
	want := "UPDATE issues SET await_type = 'human', await_id = 'approve', timeout_ns = 7200000000000 WHERE id = 'bd-g1'"
	if !strings.Contains(sql, want) {
		t.Fatalf("bd sql call = %q, want it to contain %q", sql, want)
	}
}

// TestBdStoreCreateWithoutAwaitSkipsSQL keeps ordinary creates at one bd call.
func TestBdStoreCreateWithoutAwaitSkipsSQL(t *testing.T) {
	runner := func(_, name string, args ...string) ([]byte, error) {
		if name == "bd" && len(args) > 0 && args[0] == "sql" {
			t.Fatalf("unexpected bd sql for a bead with no gate condition: %v", args)
		}
		return []byte(`{"id":"bd-t1","title":"t","status":"open","issue_type":"task","created_at":"2026-12-16T00:00:00Z"}`), nil
	}
	if _, err := beads.NewBdStore(t.TempDir(), runner).Create(beads.Bead{Title: "t"}); err != nil {
		t.Fatalf("Create: %v", err)
	}
}

// TestBdStoreGateAwaitRejectsBadTimeout fails before touching bd.
func TestBdStoreGateAwaitRejectsBadTimeout(t *testing.T) {
	runner := func(_, name string, args ...string) ([]byte, error) {
		t.Fatalf("bd must not run for an invalid gate timeout: %s %v", name, args)
		return nil, nil
	}
	if _, err := beads.NewBdStore(t.TempDir(), runner).Create(beads.Bead{Title: "g", Type: "gate", AwaitType: "human", Timeout: "soon"}); err == nil {
		t.Fatal("Create accepted timeout \"soon\"")
	}
}

// TestBdStoreGateAwaitRealBd drives a real bd binary (embedded dolt): both
// the single-bead create and the `bd create --graph` path must leave
// await_type/await_id/timeout on the stored row, readable via `bd show`.
func TestBdStoreGateAwaitRealBd(t *testing.T) {
	if _, err := exec.LookPath("bd"); err != nil {
		t.Skipf("bd not on PATH: %v", err)
	}
	if _, err := exec.LookPath("dolt"); err != nil {
		t.Skipf("dolt not on PATH: %v", err)
	}
	store, _ := newConditionalIntegrationBdStoreUnit(t)

	created, err := store.Create(beads.Bead{Title: "Gate: human approve", Type: "gate", AwaitType: "human", AwaitID: "approve", Timeout: "90m"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	got, err := store.Get(created.ID)
	if err != nil {
		t.Fatalf("Get: %v", err)
	}
	if got.AwaitType != "human" || got.AwaitID != "approve" || got.Timeout != "1h30m0s" {
		t.Fatalf("stored await = %q/%q/%q, want human/approve/1h30m0s", got.AwaitType, got.AwaitID, got.Timeout)
	}

	withRef, err := store.Create(beads.Bead{Title: "has pr", ExternalRef: "https://github.com/example/repo/pull/7"})
	if err != nil {
		t.Fatalf("Create(external_ref): %v", err)
	}
	if refGot, err := store.Get(withRef.ID); err != nil || refGot.ExternalRef != "https://github.com/example/repo/pull/7" {
		t.Fatalf("external_ref round trip = %q, %v", refGot.ExternalRef, err)
	}

	plan := &beads.GraphApplyPlan{Nodes: []beads.GraphApplyNode{
		{Key: "work", Title: "Merge", Type: "task"},
		{Key: "gate", Title: "Gate: human merge-ok", Type: "gate", AwaitType: "human", AwaitID: "merge-ok"},
	}, Edges: []beads.GraphApplyEdge{{FromKey: "work", ToKey: "gate", Type: "blocks"}}}
	res, err := store.ApplyGraphPlan(context.Background(), plan)
	if err != nil {
		t.Fatalf("ApplyGraphPlan: %v", err)
	}
	gate, err := store.Get(res.IDs["gate"])
	if err != nil {
		t.Fatalf("Get(gate): %v", err)
	}
	if gate.AwaitType != "human" || gate.AwaitID != "merge-ok" {
		t.Fatalf("graph gate await = %q/%q, want human/merge-ok", gate.AwaitType, gate.AwaitID)
	}
	work, err := store.Get(res.IDs["work"])
	if err != nil {
		t.Fatalf("Get(work): %v", err)
	}
	if work.AwaitType != "" {
		t.Fatalf("non-gate node got await_type %q", work.AwaitType)
	}
}

// newConditionalIntegrationBdStoreUnit mirrors the integration-tagged
// newConditionalIntegrationBdStore (git init + bd init in a TempDir, BEADS_DIR
// pinned, dolt-server env cleared) for this untagged real-bd row.
func newConditionalIntegrationBdStoreUnit(t *testing.T) (*beads.BdStore, string) {
	t.Helper()
	dir := t.TempDir()
	testutil.RunGit(t, dir, "init", "--quiet")
	runner := beads.ExecCommandRunnerWithEnv(map[string]string{
		"BEADS_DIR":              filepath.Join(dir, ".beads"),
		"BEADS_DOLT_AUTO_START":  "0",
		"BEADS_DOLT_SERVER_HOST": "",
		"BEADS_DOLT_SERVER_PORT": "",
	})
	if out, err := runner(dir, "bd", "init", "-p", "tst", "--skip-hooks", "--skip-agents"); err != nil {
		t.Fatalf("bd init: %v\n%s", err, out)
	}
	return beads.NewBdStore(dir, runner), dir
}
