package beads

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	beadslib "github.com/steveyegge/beads"
)

// readyOutcomeBatchStorage is a beadslib.Storage that answers the three reads
// the native Ready work-outcome filter can make — the per-candidate
// GetDependenciesWithMetadata, and the batched GetDependencyRecordsForIssues +
// GetIssuesByIDs pair — from one in-memory edge/issue graph, counting every
// storage API call by kind.
type readyOutcomeBatchStorage struct {
	beadslib.Storage
	edges  map[string][]*beadslib.Dependency
	issues map[string]*beadslib.Issue

	perCandidateCalls int
	edgeCalls         int
	issueCalls        int
}

// GetDependenciesWithMetadata answers the per-candidate read the fallback path
// makes: the candidate's edges joined to their target rows, skipping a target
// the graph does not hold, the way the Dolt store does.
func (f *readyOutcomeBatchStorage) GetDependenciesWithMetadata(_ context.Context, issueID string) ([]*beadslib.IssueWithDependencyMetadata, error) {
	f.perCandidateCalls++
	var out []*beadslib.IssueWithDependencyMetadata
	for _, dep := range f.edges[issueID] {
		if dep == nil {
			continue
		}
		issue, ok := f.issues[dep.DependsOnID]
		if !ok || issue == nil {
			continue
		}
		out = append(out, &beadslib.IssueWithDependencyMetadata{Issue: *issue, DependencyType: dep.Type})
	}
	return out, nil
}

// GetDependencyRecordsForIssues answers the batched source-keyed edge read,
// returning each held id's edges exactly as stored (nil entries included).
func (f *readyOutcomeBatchStorage) GetDependencyRecordsForIssues(_ context.Context, issueIDs []string) (map[string][]*beadslib.Dependency, error) {
	f.edgeCalls++
	out := make(map[string][]*beadslib.Dependency, len(issueIDs))
	for _, id := range issueIDs {
		if deps, ok := f.edges[id]; ok {
			out[id] = deps
		}
	}
	return out, nil
}

// GetIssuesByIDs answers the batched issue read, returning each held id's row
// exactly as stored (a nil row included) and nothing for an unknown id.
func (f *readyOutcomeBatchStorage) GetIssuesByIDs(_ context.Context, ids []string) ([]*beadslib.Issue, error) {
	f.issueCalls++
	var out []*beadslib.Issue
	for _, id := range ids {
		if issue, ok := f.issues[id]; ok {
			out = append(out, issue)
		}
	}
	return out, nil
}

// readyOutcomePerCandidateOnlyStorage hides the batched edge read behind a
// plain beadslib.Storage so the same graph can be run through the fallback
// path. It is a value wrapper, not an embedding, so the capability probe
// cannot see through it.
type readyOutcomePerCandidateOnlyStorage struct {
	beadslib.Storage
	inner *readyOutcomeBatchStorage
}

// GetDependenciesWithMetadata forwards the only read the fallback path makes.
func (f *readyOutcomePerCandidateOnlyStorage) GetDependenciesWithMetadata(ctx context.Context, issueID string) ([]*beadslib.IssueWithDependencyMetadata, error) {
	return f.inner.GetDependenciesWithMetadata(ctx, issueID)
}

func readyOutcomeIssue(id string, status beadslib.Status, metadata string) *beadslib.Issue {
	issue := &beadslib.Issue{ID: id, Title: id, Status: status, IssueType: beadslib.TypeTask, Priority: 2}
	if metadata != "" {
		issue.Metadata = json.RawMessage(metadata)
	}
	return issue
}

func readyOutcomeEdge(from, to, depType string) *beadslib.Dependency {
	return &beadslib.Dependency{IssueID: from, DependsOnID: to, Type: beadslib.DependencyType(depType)}
}

const readyOutcomeBlockedMeta = `{"pc.work_outcome":"blocked"}`

// Blocker metadata for the passed-step readiness override: only a formula
// step bead (pc.step_ref) whose control-plane step passed stops its blocked
// work outcome from withholding dependents.
const (
	readyOutcomePassedStepMeta = `{"pc.step_ref":"mol.review","pc.outcome":"pass","pc.work_outcome":"blocked"}`
	readyOutcomePassedWorkMeta = `{"pc.outcome":"pass","pc.work_outcome":"blocked"}`
	readyOutcomeFailedStepMeta = `{"pc.step_ref":"mol.review","pc.outcome":"fail","pc.work_outcome":"blocked"}`
)

// readyOutcomeShapedGraph builds the graph every shape of the veto rule sees:
// no edges; closed+blocked (vetoed); closed without an outcome (kept); open
// with the blocked outcome (kept); a non-ready-blocking edge to a vetoing
// target (ignored); mixed edges where one vetoes (vetoed); a dangling target
// (kept); a nil edge entry and a nil issue row (tolerated); a passed formula
// step closed blocked (kept), a plain work bead closed pass+blocked (vetoed),
// a failed formula step closed blocked (vetoed); plus 25 bulk
// candidates behind two closed-without-outcome blockers each. It returns the
// storage, the candidates in order, and the ids the rule must remove.
func readyOutcomeShapedGraph() (*readyOutcomeBatchStorage, []Bead, map[string]bool) {
	storage := &readyOutcomeBatchStorage{
		edges: map[string][]*beadslib.Dependency{
			"pc-vetoed":       {readyOutcomeEdge("pc-vetoed", "pc-gaveup", "blocks")},
			"pc-closed-plain": {readyOutcomeEdge("pc-closed-plain", "pc-done", "blocks")},
			"pc-open-blocked": {readyOutcomeEdge("pc-open-blocked", "pc-open-gaveup", "waits-for")},
			"pc-nonblocking":  {readyOutcomeEdge("pc-nonblocking", "pc-gaveup", "related")},
			"pc-mixed": {
				readyOutcomeEdge("pc-mixed", "pc-done", "blocks"),
				readyOutcomeEdge("pc-mixed", "pc-gaveup", "conditional-blocks"),
			},
			"pc-dangling":          {readyOutcomeEdge("pc-dangling", "pc-missing", "blocks")},
			"pc-nil-edge":          {nil, readyOutcomeEdge("pc-nil-edge", "pc-done", "blocks")},
			"pc-nil-issue":         {readyOutcomeEdge("pc-nil-issue", "pc-nil-row", "blocks")},
			"pc-after-passed-step": {readyOutcomeEdge("pc-after-passed-step", "pc-passed-step", "blocks")},
			"pc-after-passed-work": {readyOutcomeEdge("pc-after-passed-work", "pc-passed-work", "blocks")},
			"pc-after-failed-step": {readyOutcomeEdge("pc-after-failed-step", "pc-failed-step", "blocks")},
		},
		issues: map[string]*beadslib.Issue{
			"pc-gaveup":      readyOutcomeIssue("pc-gaveup", beadslib.StatusClosed, readyOutcomeBlockedMeta),
			"pc-done":        readyOutcomeIssue("pc-done", beadslib.StatusClosed, ""),
			"pc-open-gaveup": readyOutcomeIssue("pc-open-gaveup", beadslib.StatusOpen, readyOutcomeBlockedMeta),
			"pc-nil-row":     nil,
			"pc-passed-step": readyOutcomeIssue("pc-passed-step", beadslib.StatusClosed, readyOutcomePassedStepMeta),
			"pc-passed-work": readyOutcomeIssue("pc-passed-work", beadslib.StatusClosed, readyOutcomePassedWorkMeta),
			"pc-failed-step": readyOutcomeIssue("pc-failed-step", beadslib.StatusClosed, readyOutcomeFailedStepMeta),
		},
	}
	candidates := []Bead{
		{ID: "pc-none"},
		{ID: "pc-vetoed"},
		{ID: "pc-closed-plain"},
		{ID: "pc-open-blocked"},
		{ID: "pc-nonblocking"},
		{ID: "pc-mixed"},
		{ID: "pc-dangling"},
		{ID: "pc-nil-edge"},
		{ID: "pc-nil-issue"},
		{ID: "pc-after-passed-step"},
		{ID: "pc-after-passed-work"},
		{ID: "pc-after-failed-step"},
	}
	for i := range 25 {
		id := fmt.Sprintf("pc-bulk-%02d", i)
		blocker := fmt.Sprintf("pc-bulk-blocker-%02d", i)
		candidates = append(candidates, Bead{ID: id})
		storage.edges[id] = []*beadslib.Dependency{
			readyOutcomeEdge(id, "pc-done", "blocks"),
			readyOutcomeEdge(id, blocker, "blocks"),
		}
		storage.issues[blocker] = readyOutcomeIssue(blocker, beadslib.StatusClosed, "")
	}
	return storage, candidates, map[string]bool{"pc-vetoed": true, "pc-mixed": true, "pc-after-passed-work": true, "pc-after-failed-step": true}
}

func readyOutcomeIDs(beads []Bead) []string {
	ids := make([]string, 0, len(beads))
	for _, b := range beads {
		ids = append(ids, b.ID)
	}
	return ids
}

func assertReadyOutcomeFiltered(t *testing.T, got, candidates []Bead, removed map[string]bool) {
	t.Helper()
	gotIDs := make(map[string]bool, len(got))
	for _, b := range got {
		gotIDs[b.ID] = true
	}
	for _, c := range candidates {
		if want := !removed[c.ID]; gotIDs[c.ID] != want {
			t.Errorf("candidate %s kept = %v, want %v", c.ID, gotIDs[c.ID], want)
		}
	}
	if len(got) != len(candidates)-len(removed) {
		t.Errorf("filtered set has %d beads, want %d", len(got), len(candidates)-len(removed))
	}
}

// TestNativeDoltStoreReadyWorkOutcomeFilterBatchesBlockerRead pins the cost
// of the pc.work_outcome veto on a batch-capable storage: N candidates cost
// exactly one edge read and one issue read, not one storage API call per
// candidate (#6491 — on a served store each call is a round trip, and one
// per candidate exhausted the whole native read-retry budget every controller
// tick). The filtered set must be exactly what the veto rule says.
func TestNativeDoltStoreReadyWorkOutcomeFilterBatchesBlockerRead(t *testing.T) {
	storage, candidates, removed := readyOutcomeShapedGraph()
	store := newNativeDoltStoreForTest(storage)

	got, err := store.filterReadyByWorkOutcome(context.Background(), storage, candidates)
	if err != nil {
		t.Fatalf("filterReadyByWorkOutcome: %v", err)
	}
	if storage.edgeCalls != 1 || storage.issueCalls != 1 || storage.perCandidateCalls != 0 {
		t.Errorf("storage API calls for %d candidates: edge=%d issue=%d per-candidate=%d, want edge=1 issue=1 per-candidate=0: the blocked-outcome blocker read must be batched, not one call per candidate",
			len(candidates), storage.edgeCalls, storage.issueCalls, storage.perCandidateCalls)
	}
	assertReadyOutcomeFiltered(t, got, candidates, removed)
}

// TestNativeDoltStoreReadyWorkOutcomeFilterPathsAgree runs the SAME shaped
// graph through the batched path and, behind a wrapper that hides the batched
// edge read, through the per-candidate fallback, and pins that the two return
// the identical filtered set — the fallback is the reference the batch must
// reproduce.
func TestNativeDoltStoreReadyWorkOutcomeFilterPathsAgree(t *testing.T) {
	storage, candidates, removed := readyOutcomeShapedGraph()
	store := newNativeDoltStoreForTest(storage)

	batched, err := store.filterReadyByWorkOutcome(context.Background(), storage, candidates)
	if err != nil {
		t.Fatalf("batched filterReadyByWorkOutcome: %v", err)
	}
	perCandidate := &readyOutcomePerCandidateOnlyStorage{inner: storage}
	fallback, err := store.filterReadyByWorkOutcome(context.Background(), perCandidate, candidates)
	if err != nil {
		t.Fatalf("fallback filterReadyByWorkOutcome: %v", err)
	}
	if storage.perCandidateCalls != len(candidates) {
		t.Errorf("fallback per-candidate calls = %d, want %d (one per candidate): the wrapper did not hide the batched read", storage.perCandidateCalls, len(candidates))
	}
	if got, want := readyOutcomeIDs(fallback), readyOutcomeIDs(batched); strings.Join(got, ",") != strings.Join(want, ",") {
		t.Errorf("fallback filtered = %v, batched filtered = %v: the two paths must agree", got, want)
	}
	assertReadyOutcomeFiltered(t, fallback, candidates, removed)
}

// TestNativeDoltStoreReadyWorkOutcomeFilterBatchIsEdgeOrderIndependent pins
// that the batched verdict — kept, vetoed, or which malformed blocker the error
// names — does not change with the order the store returns a candidate's
// edges in. The batched edge read is store-sorted and the per-candidate read
// is not, so an order-sensitive veto would let the two paths disagree.
func TestNativeDoltStoreReadyWorkOutcomeFilterBatchIsEdgeOrderIndependent(t *testing.T) {
	// pc-dep references a vetoing blocker and a malformed one; the error must
	// win in both permutations, naming the same candidate and blocker.
	// pc-two-bad references two malformed blockers; the lower id must be named
	// in both permutations.
	vetoEdge := readyOutcomeEdge("pc-dep", "pc-gaveup", "blocks")
	badEdge := readyOutcomeEdge("pc-dep", "pc-garbled", "blocks")
	badA := readyOutcomeEdge("pc-two-bad", "pc-garbled-a", "blocks")
	badB := readyOutcomeEdge("pc-two-bad", "pc-garbled-b", "blocks")
	issues := map[string]*beadslib.Issue{
		"pc-gaveup":    readyOutcomeIssue("pc-gaveup", beadslib.StatusClosed, readyOutcomeBlockedMeta),
		"pc-garbled":   readyOutcomeIssue("pc-garbled", beadslib.StatusClosed, `{not json`),
		"pc-garbled-a": readyOutcomeIssue("pc-garbled-a", beadslib.StatusClosed, `{not json`),
		"pc-garbled-b": readyOutcomeIssue("pc-garbled-b", beadslib.StatusClosed, `{not json`),
	}
	tests := []struct {
		name       string
		edges      map[string][]*beadslib.Dependency
		candidates []Bead
		wantErr    []string
	}{
		{
			name:       "veto before malformed",
			edges:      map[string][]*beadslib.Dependency{"pc-dep": {vetoEdge, badEdge}},
			candidates: []Bead{{ID: "pc-dep"}},
			wantErr:    []string{"pc-dep", "pc-garbled"},
		},
		{
			name:       "malformed before veto",
			edges:      map[string][]*beadslib.Dependency{"pc-dep": {badEdge, vetoEdge}},
			candidates: []Bead{{ID: "pc-dep"}},
			wantErr:    []string{"pc-dep", "pc-garbled"},
		},
		{
			name:       "two malformed, a first",
			edges:      map[string][]*beadslib.Dependency{"pc-two-bad": {badA, badB}},
			candidates: []Bead{{ID: "pc-two-bad"}},
			wantErr:    []string{"pc-two-bad", "pc-garbled-a"},
		},
		{
			name:       "two malformed, b first",
			edges:      map[string][]*beadslib.Dependency{"pc-two-bad": {badB, badA}},
			candidates: []Bead{{ID: "pc-two-bad"}},
			wantErr:    []string{"pc-two-bad", "pc-garbled-a"},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			storage := &readyOutcomeBatchStorage{edges: tt.edges, issues: issues}
			store := newNativeDoltStoreForTest(storage)
			_, err := store.filterReadyByWorkOutcome(context.Background(), storage, tt.candidates)
			if err == nil {
				t.Fatal("filterReadyByWorkOutcome: want an error for unparsable blocker metadata, got nil")
			}
			for _, want := range tt.wantErr {
				if !strings.Contains(err.Error(), want) {
					t.Errorf("error %q does not name %q", err, want)
				}
			}
		})
	}

	// And with no malformed blocker in play, the verdict itself: a vetoing
	// edge is found whether it sorts first or last among a candidate's edges.
	for _, edges := range [][]*beadslib.Dependency{
		{readyOutcomeEdge("pc-mixed", "pc-done", "blocks"), readyOutcomeEdge("pc-mixed", "pc-gaveup", "blocks")},
		{readyOutcomeEdge("pc-mixed", "pc-gaveup", "blocks"), readyOutcomeEdge("pc-mixed", "pc-done", "blocks")},
	} {
		storage := &readyOutcomeBatchStorage{
			edges:  map[string][]*beadslib.Dependency{"pc-mixed": edges},
			issues: map[string]*beadslib.Issue{"pc-gaveup": issues["pc-gaveup"], "pc-done": readyOutcomeIssue("pc-done", beadslib.StatusClosed, "")},
		}
		store := newNativeDoltStoreForTest(storage)
		got, err := store.filterReadyByWorkOutcome(context.Background(), storage, []Bead{{ID: "pc-mixed"}})
		if err != nil {
			t.Fatalf("filterReadyByWorkOutcome: %v", err)
		}
		if len(got) != 0 {
			t.Errorf("edges %s,%s: filtered = %v, want empty (vetoed regardless of edge order)", edges[0].DependsOnID, edges[1].DependsOnID, readyOutcomeIDs(got))
		}
	}
}

// TestNativeDoltStoreReadyWorkOutcomeFilterBatchReportsBadBlockerMetadata pins
// that the batched path keeps the per-candidate path's failure contract for a
// hydrated blocker: metadata that does not parse is an error naming the
// candidate and the blocker, never a silently-kept or silently-dropped
// candidate.
func TestNativeDoltStoreReadyWorkOutcomeFilterBatchReportsBadBlockerMetadata(t *testing.T) {
	storage := &readyOutcomeBatchStorage{
		edges:  map[string][]*beadslib.Dependency{"pc-dep": {readyOutcomeEdge("pc-dep", "pc-garbled", "blocks")}},
		issues: map[string]*beadslib.Issue{"pc-garbled": readyOutcomeIssue("pc-garbled", beadslib.StatusClosed, `{not json`)},
	}
	store := newNativeDoltStoreForTest(storage)
	_, err := store.filterReadyByWorkOutcome(context.Background(), storage, []Bead{{ID: "pc-dep"}})
	if err == nil {
		t.Fatal("filterReadyByWorkOutcome: want an error for unparsable blocker metadata, got nil")
	}
	for _, want := range []string{"pc-dep", "pc-garbled"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("error %q does not name %q", err, want)
		}
	}
}

// TestNativeDoltStoreReadyWorkOutcomeFilterFallsBackPerCandidate pins that a
// storage without the batched dependency-record read still gets the veto,
// through the original per-candidate GetDependenciesWithMetadata path, one
// storage API call per candidate.
func TestNativeDoltStoreReadyWorkOutcomeFilterFallsBackPerCandidate(t *testing.T) {
	calls := 0
	storage := &nativeDoltStorageSpy{
		getDependenciesWithMetadata: func(_ context.Context, id string) ([]*beadslib.IssueWithDependencyMetadata, error) {
			calls++
			if id != "pc-vetoed" {
				return nil, nil
			}
			return []*beadslib.IssueWithDependencyMetadata{
				nativeReadyGateBlocker("pc-gaveup", beadslib.StatusClosed, beadslib.DependencyType("blocks"), readyOutcomeBlockedMeta),
			}, nil
		},
	}
	store := newNativeDoltStoreForTest(storage)
	got, err := store.filterReadyByWorkOutcome(context.Background(), storage, []Bead{{ID: "pc-kept"}, {ID: "pc-vetoed"}})
	if err != nil {
		t.Fatalf("filterReadyByWorkOutcome: %v", err)
	}
	if calls != 2 {
		t.Errorf("per-candidate storage API calls = %d, want 2 (one per candidate on a storage with no batch read)", calls)
	}
	if len(got) != 1 || got[0].ID != "pc-kept" {
		t.Errorf("filtered = %+v, want [pc-kept]", got)
	}
}
