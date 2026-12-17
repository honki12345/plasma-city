package api

import (
	"context"
	"testing"

	"github.com/honki12345/plasma-city/internal/beads"
	"github.com/honki12345/plasma-city/internal/runproj"
)

// newLiveRootRunServer folds an event log that last saw run-live in progress,
// and gives the server a city store that holds the root's current state.
func newLiveRootRunServer(t *testing.T, storeRoot beads.Bead) (*Server, *beads.MemStore) {
	t.Helper()
	root := runRootBead("run-live", "mol-x", "in_progress")
	step := runChildBead("run-live.1", "run-live", "in_progress", nil)
	s := newRunServer(t, beadCreatedEvent(1, root), beadCreatedEvent(2, step))
	store := beads.NewMemStore()
	store.HonorExplicitIDs = true
	if storeRoot.ID != "" {
		// Create always opens; move the bead to the wanted status after.
		if _, err := store.Create(storeRoot); err != nil {
			t.Fatal(err)
		}
		if storeRoot.Status != "open" {
			status := storeRoot.Status
			if err := store.Update(storeRoot.ID, beads.UpdateOpts{Status: &status}); err != nil {
				t.Fatal(err)
			}
		}
	}
	fs := s.state.(*fakeState)
	fs.cityBeadStore = store
	fs.stores = map[string]beads.Store{}
	return s, store
}

func listRunStatus(t *testing.T, s *Server, id string) (Run, RunStatusCounts) {
	t.Helper()
	out, err := s.humaHandleRunsList(context.Background(), &RunsListInput{CityScope: CityScope{CityName: "test-city"}})
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range out.Body.Runs {
		if r.RunID == id {
			return r, out.Body.StatusCounts
		}
	}
	t.Fatalf("run %s not listed: %+v", id, out.Body.Runs)
	return Run{}, RunStatusCounts{}
}

// TestRunsListReflectsRootClosedOutsideTheEventLog: a root closed by `bd
// close` (no event reached the log) must not stay active.
func TestRunsListReflectsRootClosedOutsideTheEventLog(t *testing.T) {
	closed := runRootBead("run-live", "mol-x", "closed")
	closed.Metadata["pc.outcome"] = "fail"
	s, _ := newLiveRootRunServer(t, closed)

	run, counts := listRunStatus(t, s, "run-live")
	if run.Status != RunStatusFailed {
		t.Fatalf("status = %q, want failed (the store's closed root wins over the stale fold)", run.Status)
	}
	if counts.Active != 0 || counts.Failed != 1 {
		t.Fatalf("counts = %+v, want the census to follow the live root", counts)
	}

	got, err := s.humaHandleRunGet(context.Background(), &RunGetInput{CityScope: CityScope{CityName: "test-city"}, RunID: "run-live"})
	if err != nil || got.Body.Status != RunStatusFailed {
		t.Fatalf("run get = %+v, %v; want failed", got, err)
	}
	steps, err := s.humaHandleRunSteps(context.Background(), &RunStepsInput{CityScope: CityScope{CityName: "test-city"}, RunID: "run-live"})
	if err != nil {
		t.Fatal(err)
	}
	for _, st := range steps.Body.Steps {
		if st.Status == RunStepStatusActive {
			t.Fatalf("step %s still active under a closed run", st.ID)
		}
	}
}

// TestRunsListHandClosedGraphRootIsCanceled: `bd close` without an outcome
// on a graph.v2 root is a canceled run, not a completed one.
func TestRunsListHandClosedGraphRootIsCanceled(t *testing.T) {
	s, _ := newLiveRootRunServer(t, runRootBead("run-live", "mol-x", "closed"))
	run, _ := listRunStatus(t, s, "run-live")
	if run.Status != RunStatusCanceled {
		t.Fatalf("status = %q, want canceled", run.Status)
	}
}

// TestRunsListKeepsFoldWhenStoreAgrees: an open live root changes nothing.
func TestRunsListKeepsFoldWhenStoreAgrees(t *testing.T) {
	s, _ := newLiveRootRunServer(t, runRootBead("run-live", "mol-x", "in_progress"))
	run, _ := listRunStatus(t, s, "run-live")
	if run.Status != RunStatusActive {
		t.Fatalf("status = %q, want active", run.Status)
	}
}

// TestRunsListDoesNotRereadTerminalRuns: closed runs never cost a store read.
func TestRunsListDoesNotRereadTerminalRuns(t *testing.T) {
	root := runRootBead("run-done", "mol-x", "closed")
	root.Metadata["pc.outcome"] = "pass"
	s := newRunServer(t, beadCreatedEvent(1, root))
	store := &countingWorkflowStore{Store: beads.NewMemStore()}
	fs := s.state.(*fakeState)
	fs.cityBeadStore = store
	fs.stores = map[string]beads.Store{}
	run, _ := listRunStatus(t, s, "run-done")
	if run.Status != RunStatusCompleted {
		t.Fatalf("status = %q, want completed", run.Status)
	}
	if store.gets != 0 {
		t.Fatalf("store gets = %d, want 0", store.gets)
	}
}

func TestCanonicalStatusHandClosedContracts(t *testing.T) {
	for _, tc := range []struct {
		contract string
		want     runproj.CanonicalRunStatus
	}{
		{"graph.v2", runproj.CanonicalRunStatusCanceled},
		{"", runproj.CanonicalRunStatusCompleted},
	} {
		root := beads.Bead{Status: "closed", Metadata: map[string]string{}}
		if tc.contract != "" {
			root.Metadata["pc.formula_contract"] = tc.contract
		}
		if got := runproj.CanonicalRunStatusForLane(runproj.RunLane{}, &root, 0); got != tc.want {
			t.Fatalf("contract %q: %q, want %q", tc.contract, got, tc.want)
		}
	}
}

