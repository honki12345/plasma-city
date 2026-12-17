package dispatch

import (
	"testing"

	"github.com/honki12345/plasma-city/internal/beadmeta"
	"github.com/honki12345/plasma-city/internal/beads"
)

// These tests pin gastownhall/gascity#9507 on the shape that stalled a real
// check loop: one ralph iteration scope whose verify and review branches run in
// parallel, each paired with its scope-check, and a fix step that needs both
// (the graph compiler rewrites those edges onto the two scope-checks). Verify
// fails while review is still claimed by its worker, and review closes much
// later. The iteration body must close fail once review settles, so the ralph
// control can mint the next iteration; before the fix the verify scope-check
// burned its retry budget on a refused body close and review's scope-check was
// skipped, leaving the body open with nothing to re-check it.

const loopScopeRef = "demo.vr-loop.iteration.2"

type parallelLoopFixture struct {
	store       beads.Store
	body        beads.Bead
	verify      beads.Bead
	review      beads.Bead
	fix         beads.Bead
	verifyCheck beads.Bead
	reviewCheck beads.Bead
	fixCheck    beads.Bead
}

func newParallelLoopFixture(t *testing.T, store beads.Store) parallelLoopFixture {
	t.Helper()
	f := parallelLoopFixture{store: store}
	f.body = mustCreateWorkflowBead(t, store, beads.Bead{Title: "verify-review iteration", Type: "task", Metadata: map[string]string{
		beadmeta.KindMetadataKey:       beadmeta.KindScope,
		beadmeta.ScopeRoleMetadataKey:  beadmeta.ScopeRoleBody,
		beadmeta.RootBeadIDMetadataKey: "wf-1",
		beadmeta.ScopeRefMetadataKey:   "card",
		beadmeta.StepRefMetadataKey:    loopScopeRef,
	}})
	member := func(step string) beads.Bead {
		return mustCreateWorkflowBead(t, store, beads.Bead{Title: step, Type: "task", Metadata: map[string]string{
			beadmeta.RootBeadIDMetadataKey: "wf-1",
			beadmeta.ScopeRefMetadataKey:   loopScopeRef,
			beadmeta.ScopeRoleMetadataKey:  beadmeta.ScopeRoleMember,
			beadmeta.OnFailMetadataKey:     "abort_scope",
			beadmeta.StepRefMetadataKey:    loopScopeRef + "." + step,
		}})
	}
	check := func(subject beads.Bead, step string) beads.Bead {
		created := mustCreateWorkflowBead(t, store, beads.Bead{Title: "Finalize scope for " + step, Type: "task", Metadata: map[string]string{
			beadmeta.KindMetadataKey:       beadmeta.KindScopeCheck,
			beadmeta.RootBeadIDMetadataKey: "wf-1",
			beadmeta.ScopeRefMetadataKey:   loopScopeRef,
			beadmeta.ScopeRoleMetadataKey:  beadmeta.ScopeRoleControl,
			beadmeta.OnFailMetadataKey:     "abort_scope",
			beadmeta.StepRefMetadataKey:    loopScopeRef + "." + step + "-scope-check",
			beadmeta.ControlForMetadataKey: loopScopeRef + "." + step,
		}})
		mustDepAdd(t, store, created.ID, subject.ID, "blocks")
		return mustGetBead(t, store, created.ID)
	}
	f.verify = member("verify")
	f.review = member("review")
	f.fix = member("fix")
	f.verifyCheck = check(f.verify, "verify")
	f.reviewCheck = check(f.review, "review")
	f.fixCheck = check(f.fix, "fix")
	mustDepAdd(t, store, f.fix.ID, f.verifyCheck.ID, "blocks")
	mustDepAdd(t, store, f.fix.ID, f.reviewCheck.ID, "blocks")
	for _, id := range []string{f.verify.ID, f.review.ID, f.fix.ID} {
		mustDepAdd(t, store, f.body.ID, id, "blocks")
	}
	return f
}

func loopStores() []struct {
	name string
	open func() beads.Store
} {
	return []struct {
		name string
		open func() beads.Store
	}{
		// bd refuses an unforced close of a bead whose blocker is in_progress.
		{name: "bd-close-policy", open: func() beads.Store { return newStrictCloseStore() }},
		{name: "mem", open: func() beads.Store { return beads.NewMemStore() }},
	}
}

func claimLoopMember(t *testing.T, store beads.Store, id, worker string) {
	t.Helper()
	status := "in_progress"
	if err := store.Update(id, beads.UpdateOpts{Status: &status, Assignee: &worker}); err != nil {
		t.Fatalf("claim %s: %v", id, err)
	}
}

// workerCloseLoopMember is a worker's own close of its step: a plain status
// update that runs no dispatch code.
func workerCloseLoopMember(t *testing.T, store beads.Store, id string, metadata map[string]string) {
	t.Helper()
	closed := "closed"
	if err := store.Update(id, beads.UpdateOpts{Status: &closed, Metadata: metadata}); err != nil {
		t.Fatalf("worker close %s: %v", id, err)
	}
}

func processLoopControl(t *testing.T, store beads.Store, id string) ControlResult {
	t.Helper()
	result, err := ProcessControl(store, mustGetBead(t, store, id), ProcessOptions{})
	if err != nil {
		t.Fatalf("ProcessControl(%s): %v", id, err)
	}
	return result
}

func wantLoopBead(t *testing.T, store beads.Store, label, id, status, outcome string) beads.Bead {
	t.Helper()
	got := mustGetBead(t, store, id)
	if got.Status != status || got.Metadata[beadmeta.OutcomeMetadataKey] != outcome {
		t.Fatalf("%s %s = %s/%q, want %s/%q", label, id, got.Status, got.Metadata[beadmeta.OutcomeMetadataKey], status, outcome)
	}
	return got
}

// TestScopeAbortWaitsForClaimedParallelBranch: verify fails first while review
// is still claimed. The verify scope-check must not fail or retry; it skips
// fix, leaves review and review's scope-check alone, marks the body and closes
// itself. When review closes later, review's scope-check closes the body fail.
func TestScopeAbortWaitsForClaimedParallelBranch(t *testing.T) {
	t.Parallel()
	for _, tc := range loopStores() {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			f := newParallelLoopFixture(t, tc.open())
			claimLoopMember(t, f.store, f.verify.ID, "verifier")
			claimLoopMember(t, f.store, f.review.ID, "reviewer")
			workerCloseLoopMember(t, f.store, f.verify.ID, map[string]string{
				beadmeta.OutcomeMetadataKey: beadmeta.OutcomeFail,
				"evidence.ci":               "lockfile had changes",
			})

			result := processLoopControl(t, f.store, f.verifyCheck.ID)
			if !result.Processed || result.Action != "scope-fail" {
				t.Fatalf("verify scope-check result = %+v, want processed scope-fail", result)
			}
			wantLoopBead(t, f.store, "verify scope-check", f.verifyCheck.ID, "closed", beadmeta.OutcomePass)
			wantLoopBead(t, f.store, "fix", f.fix.ID, "closed", beadmeta.OutcomeSkipped)
			wantLoopBead(t, f.store, "fix scope-check", f.fixCheck.ID, "closed", beadmeta.OutcomeSkipped)
			review := wantLoopBead(t, f.store, "review", f.review.ID, "in_progress", "")
			if review.Assignee != "reviewer" {
				t.Fatalf("review assignee = %q, want reviewer (left to its worker)", review.Assignee)
			}
			wantLoopBead(t, f.store, "review scope-check", f.reviewCheck.ID, "open", "")
			body := wantLoopBead(t, f.store, "body", f.body.ID, "open", "")
			if got := body.Metadata[beadmeta.ScopeAbortedByMetadataKey]; got != f.verifyCheck.ID {
				t.Fatalf("body %s = %q, want %q", beadmeta.ScopeAbortedByMetadataKey, got, f.verifyCheck.ID)
			}

			// Review finishes much later, with a pass of its own.
			workerCloseLoopMember(t, f.store, f.review.ID, map[string]string{
				beadmeta.OutcomeMetadataKey: beadmeta.OutcomePass,
				"review.verdict":            "needs-fix",
			})
			if !mustReadyContains(t, f.store, f.reviewCheck.ID) {
				t.Fatalf("review scope-check %s is not ready after review closed; nothing would re-check the scope", f.reviewCheck.ID)
			}
			result = processLoopControl(t, f.store, f.reviewCheck.ID)
			if !result.Processed || result.Action != "scope-fail" {
				t.Fatalf("review scope-check result = %+v, want processed scope-fail", result)
			}
			body = wantLoopBead(t, f.store, "body", f.body.ID, "closed", beadmeta.OutcomeFail)
			for key, want := range map[string]string{"evidence.ci": "lockfile had changes", "review.verdict": "needs-fix"} {
				if body.Metadata[key] != want {
					t.Fatalf("body %s = %q, want %q (propagated from members)", key, body.Metadata[key], want)
				}
			}
			wantLoopBead(t, f.store, "review", f.review.ID, "closed", beadmeta.OutcomePass)
			wantLoopBead(t, f.store, "review scope-check", f.reviewCheck.ID, "closed", beadmeta.OutcomePass)
		})
	}
}

// TestScopeAbortWithClaimedBranchStillFailsWhenItFailsToo: the late branch
// failing as well still settles the body fail exactly once.
func TestScopeAbortWithClaimedBranchStillFailsWhenItFailsToo(t *testing.T) {
	t.Parallel()
	for _, tc := range loopStores() {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			f := newParallelLoopFixture(t, tc.open())
			claimLoopMember(t, f.store, f.review.ID, "reviewer")
			workerCloseLoopMember(t, f.store, f.verify.ID, map[string]string{beadmeta.OutcomeMetadataKey: beadmeta.OutcomeFail})
			processLoopControl(t, f.store, f.verifyCheck.ID)
			wantLoopBead(t, f.store, "body", f.body.ID, "open", "")

			workerCloseLoopMember(t, f.store, f.review.ID, map[string]string{beadmeta.OutcomeMetadataKey: beadmeta.OutcomeFail})
			result := processLoopControl(t, f.store, f.reviewCheck.ID)
			if result.Action != "scope-fail" {
				t.Fatalf("review scope-check action = %q, want scope-fail", result.Action)
			}
			wantLoopBead(t, f.store, "body", f.body.ID, "closed", beadmeta.OutcomeFail)
			wantLoopBead(t, f.store, "review scope-check", f.reviewCheck.ID, "closed", beadmeta.OutcomePass)
		})
	}
}

// TestScopeParallelBranchesOtherOrders pins the orders that already worked:
// review passing first while verify is claimed, then verify failing, closes the
// body fail at once; both branches passing at different times closes it pass
// (and fix runs, so the body waits for fix).
func TestScopeParallelBranchesOtherOrders(t *testing.T) {
	t.Parallel()
	for _, tc := range loopStores() {
		t.Run(tc.name+"/review-pass-then-verify-fail", func(t *testing.T) {
			t.Parallel()
			f := newParallelLoopFixture(t, tc.open())
			claimLoopMember(t, f.store, f.verify.ID, "verifier")
			workerCloseLoopMember(t, f.store, f.review.ID, map[string]string{beadmeta.OutcomeMetadataKey: beadmeta.OutcomePass})
			if result := processLoopControl(t, f.store, f.reviewCheck.ID); result.Action != "continue" {
				t.Fatalf("review scope-check action = %q, want continue while verify runs", result.Action)
			}
			workerCloseLoopMember(t, f.store, f.verify.ID, map[string]string{beadmeta.OutcomeMetadataKey: beadmeta.OutcomeFail})
			if result := processLoopControl(t, f.store, f.verifyCheck.ID); result.Action != "scope-fail" {
				t.Fatalf("verify scope-check action = %q, want scope-fail", result.Action)
			}
			body := wantLoopBead(t, f.store, "body", f.body.ID, "closed", beadmeta.OutcomeFail)
			if _, ok := body.Metadata[beadmeta.ScopeAbortedByMetadataKey]; ok {
				t.Fatalf("body carries %s with nothing claimed at abort time", beadmeta.ScopeAbortedByMetadataKey)
			}
			wantLoopBead(t, f.store, "fix", f.fix.ID, "closed", beadmeta.OutcomeSkipped)
		})
		t.Run(tc.name+"/both-pass-at-different-times", func(t *testing.T) {
			t.Parallel()
			f := newParallelLoopFixture(t, tc.open())
			claimLoopMember(t, f.store, f.review.ID, "reviewer")
			workerCloseLoopMember(t, f.store, f.verify.ID, map[string]string{beadmeta.OutcomeMetadataKey: beadmeta.OutcomePass})
			if result := processLoopControl(t, f.store, f.verifyCheck.ID); result.Action != "continue" {
				t.Fatalf("verify scope-check action = %q, want continue", result.Action)
			}
			workerCloseLoopMember(t, f.store, f.review.ID, map[string]string{beadmeta.OutcomeMetadataKey: beadmeta.OutcomePass})
			if result := processLoopControl(t, f.store, f.reviewCheck.ID); result.Action != "continue" {
				t.Fatalf("review scope-check action = %q, want continue while fix is open", result.Action)
			}
			wantLoopBead(t, f.store, "body", f.body.ID, "open", "")
			workerCloseLoopMember(t, f.store, f.fix.ID, map[string]string{beadmeta.OutcomeMetadataKey: beadmeta.OutcomePass})
			if result := processLoopControl(t, f.store, f.fixCheck.ID); result.Action != "scope-pass" {
				t.Fatalf("fix scope-check action = %q, want scope-pass", result.Action)
			}
			wantLoopBead(t, f.store, "body", f.body.ID, "closed", beadmeta.OutcomePass)
		})
	}
}

// TestScopeSettleOnStrandedLedgerClosesFail covers a ledger the old abort
// already stranded (the real ca-1a2u shape): verify failed, its scope-check was
// quarantined, review's scope-check was skipped, review then closed pass, and
// the body is still open with no marker. Re-running review's scope-check (after
// reopening it) must close the body fail, not pass over the failed verify.
func TestScopeSettleOnStrandedLedgerClosesFail(t *testing.T) {
	t.Parallel()
	for _, tc := range loopStores() {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			f := newParallelLoopFixture(t, tc.open())
			workerCloseLoopMember(t, f.store, f.verify.ID, map[string]string{beadmeta.OutcomeMetadataKey: beadmeta.OutcomeFail})
			workerCloseLoopMember(t, f.store, f.verifyCheck.ID, map[string]string{
				beadmeta.OutcomeMetadataKey:            beadmeta.OutcomeFail,
				beadmeta.ControlQuarantinedMetadataKey: "true",
			})
			// The old abort force-closed these as skipped, review's scope-check
			// included, while review itself was still claimed.
			if _, err := f.store.CloseAll([]string{f.reviewCheck.ID, f.fix.ID, f.fixCheck.ID}, map[string]string{
				beadmeta.OutcomeMetadataKey: beadmeta.OutcomeSkipped,
			}); err != nil {
				t.Fatalf("skip members: %v", err)
			}
			workerCloseLoopMember(t, f.store, f.review.ID, map[string]string{beadmeta.OutcomeMetadataKey: beadmeta.OutcomePass})

			// Operator recovery: reopen the skipped review scope-check.
			open := "open"
			if err := f.store.Update(f.reviewCheck.ID, beads.UpdateOpts{Status: &open}); err != nil {
				t.Fatalf("reopen review scope-check: %v", err)
			}
			if result := processLoopControl(t, f.store, f.reviewCheck.ID); result.Action != "scope-fail" {
				t.Fatalf("review scope-check action = %q, want scope-fail", result.Action)
			}
			wantLoopBead(t, f.store, "body", f.body.ID, "closed", beadmeta.OutcomeFail)
		})
	}
}

func TestClearRetryEphemeraScrubsScopeAbortedBy(t *testing.T) {
	t.Parallel()
	meta := map[string]string{beadmeta.ScopeAbortedByMetadataKey: "ca-nevq", "inbox.repo": "erp"}
	clearRetryEphemera(meta)
	if _, ok := meta[beadmeta.ScopeAbortedByMetadataKey]; ok {
		t.Fatalf("clearRetryEphemera kept %s; the next iteration would start aborted", beadmeta.ScopeAbortedByMetadataKey)
	}
	if meta["inbox.repo"] != "erp" {
		t.Fatalf("clearRetryEphemera dropped unrelated metadata: %v", meta)
	}
}
