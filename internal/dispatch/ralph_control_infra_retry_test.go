package dispatch

import (
	"errors"
	"strconv"
	"testing"

	"github.com/honki12345/plasma-city/internal/beadmeta"
	"github.com/honki12345/plasma-city/internal/beads"
)

// The formula-v2 `[steps.check]` compiles to a kind=ralph CONTROL bead that
// blocks on a closed iteration and runs the check from the control
// (processRalphControl -> evaluateRalphIteration), not the kind=check bead
// processRalphCheck handles. Before the fix this lane treated every non-pass
// outcome as a verdict, so a check that exits 75 ("I could not tell") burned
// an iteration — the flow test recorded attempt_log=[1 fail, 2 fail] for a
// check that never produced a verdict (formula-spec-v2 §3.1 says 75 must not
// consume max_attempts). These tests pin the §3.1 contract on the control lane.

// newRalphControlWithClosedIteration seeds a ralph control (with an exec check)
// blocked on a closed iteration 1, the shape the compiler materializes.
func newRalphControlWithClosedIteration(t *testing.T, cityPath, checkPath string, maxAttempts int) (beads.Store, beads.Bead) {
	t.Helper()
	store := beads.NewMemStore()
	root := mustCreate(t, store, beads.Bead{
		Title:    "workflow",
		Metadata: map[string]string{"pc.kind": "workflow"},
	})
	control := mustCreate(t, store, beads.Bead{
		Title: "verify loop",
		Metadata: map[string]string{
			"pc.kind":         "ralph",
			"pc.root_bead_id": root.ID,
			"pc.step_ref":     "mol-test.verify-loop",
			"pc.step_id":      "verify-loop",
			"pc.max_attempts": strconv.Itoa(maxAttempts),
			"pc.check_mode":   "exec",
			"pc.check_path":   checkPath,
			"pc.city_path":    cityPath,
		},
	})
	iteration := mustCreate(t, store, beads.Bead{
		Title: "verify loop iteration 1",
		Metadata: map[string]string{
			"pc.kind":         "scope",
			"pc.root_bead_id": root.ID,
			"pc.step_ref":     "mol-test.verify-loop.iteration.1",
			"pc.scope_role":   "body",
			"pc.attempt":      "1",
		},
	})
	mustClose(t, store, iteration.ID)
	mustDep(t, store, control.ID, iteration.ID, "blocks")
	return store, mustGet(t, store, control.ID)
}

// TestProcessRalphControlExit75DoesNotBurnIteration is the regression for
// 결함 1 (stage-flowtest): exit 75 on the control lane must re-run the check
// attempt-free via ErrControlPending, without writing an attempt-log entry,
// spawning iteration 2, or closing the control.
func TestProcessRalphControlExit75DoesNotBurnIteration(t *testing.T) {
	t.Parallel()

	for _, tc := range blindGateCases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			cityPath := t.TempDir()
			checkPath := writeCheckScript(t, cityPath, "blind.sh", tc.script)
			store, control := newRalphControlWithClosedIteration(t, cityPath, checkPath, 3)

			_, err := processRalphControl(store, control, ProcessOptions{CityPath: cityPath})
			if !errors.Is(err, ErrControlPending) {
				t.Fatalf("processRalphControl = %v, want ErrControlPending (re-run without burning an iteration)", err)
			}
			got := mustGet(t, store, control.ID)
			if got.Status == "closed" {
				t.Fatalf("control closed on an infra outcome; want open")
			}
			if log := got.Metadata[beadmeta.AttemptLogMetadataKey]; log != "" {
				t.Errorf("pc.attempt_log = %q, want empty (no verdict was produced)", log)
			}
			if r := got.Metadata[beadmeta.CheckInfraRetryMetadataKey]; r != "1" {
				t.Errorf("pc.check_infra_retry = %q, want 1", r)
			}
			// Still exactly one iteration: the latest attempt is iteration 1.
			latest, err := findLatestAttempt(store, got)
			if err != nil {
				t.Fatalf("findLatestAttempt: %v", err)
			}
			if n := beadmeta.RetryAttemptNumber(latest.Metadata); n != 1 {
				t.Errorf("latest iteration = %d, want 1 (no iteration spawned)", n)
			}
		})
	}
}

// TestProcessRalphControlRepeatedExit75NeverExhausts reproduces the flow-test
// probe (a check that exits 75 every time, max_attempts=2): before the fix the
// control closed fail after two "fail" log entries. Now repeated passes keep
// it pending and only the infra counter moves.
func TestProcessRalphControlRepeatedExit75NeverExhausts(t *testing.T) {
	t.Parallel()
	cityPath := t.TempDir()
	checkPath := writeCheckScript(t, cityPath, "probe-exit75.sh", "#!/bin/bash\nexit 75\n")
	store, control := newRalphControlWithClosedIteration(t, cityPath, checkPath, 2)

	for pass := 1; pass <= 3; pass++ {
		_, err := processRalphControl(store, mustGet(t, store, control.ID), ProcessOptions{CityPath: cityPath})
		if !errors.Is(err, ErrControlPending) {
			t.Fatalf("pass %d: processRalphControl = %v, want ErrControlPending", pass, err)
		}
	}
	got := mustGet(t, store, control.ID)
	if got.Status == "closed" || got.Metadata[beadmeta.OutcomeMetadataKey] != "" {
		t.Fatalf("control = status %q outcome %q, want open with no outcome", got.Status, got.Metadata[beadmeta.OutcomeMetadataKey])
	}
	if r := got.Metadata[beadmeta.CheckInfraRetryMetadataKey]; r != "3" {
		t.Errorf("pc.check_infra_retry = %q, want 3", r)
	}
}

// TestProcessRalphControlVerdictStillBurnsIteration keeps a genuine verdict
// (nonzero, non-75, no infra marker) on the old path: it is logged and the
// next iteration is spawned. It also checks that a verdict clears a leftover
// infra counter so the next iteration gets a fresh attempt-free budget.
func TestProcessRalphControlVerdictStillBurnsIteration(t *testing.T) {
	t.Parallel()

	for _, tc := range verdictGateCases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			cityPath := t.TempDir()
			checkPath := writeCheckScript(t, cityPath, "verdict.sh", tc.script)
			store, control := newRalphControlWithClosedIteration(t, cityPath, checkPath, 1)
			if err := store.SetMetadata(control.ID, beadmeta.CheckInfraRetryMetadataKey, "4"); err != nil {
				t.Fatalf("prime infra counter: %v", err)
			}

			result, err := processRalphControl(store, mustGet(t, store, control.ID), ProcessOptions{CityPath: cityPath})
			if err != nil {
				t.Fatalf("processRalphControl: %v", err)
			}
			if !result.Processed || result.Action != "fail" {
				t.Fatalf("result = %+v, want processed fail (verdict burns the only iteration)", result)
			}
			got := mustGet(t, store, control.ID)
			if got.Metadata[beadmeta.OutcomeMetadataKey] != beadmeta.OutcomeFail {
				t.Errorf("pc.outcome = %q, want fail", got.Metadata[beadmeta.OutcomeMetadataKey])
			}
			if r := got.Metadata[beadmeta.CheckInfraRetryMetadataKey]; r != "" {
				t.Errorf("pc.check_infra_retry = %q, want cleared after a verdict", r)
			}
		})
	}
}

// TestProcessRalphControlInfraBudgetExhaustionFallsThrough pins the bound: once
// maxCheckInfraRetries is spent, a check that still exits 75 is treated as the
// normal non-pass path so the workflow terminates instead of pending forever.
func TestProcessRalphControlInfraBudgetExhaustionFallsThrough(t *testing.T) {
	t.Parallel()
	cityPath := t.TempDir()
	checkPath := writeCheckScript(t, cityPath, "probe-exit75.sh", "#!/bin/bash\nexit 75\n")
	store, control := newRalphControlWithClosedIteration(t, cityPath, checkPath, 1)
	if err := store.SetMetadata(control.ID, beadmeta.CheckInfraRetryMetadataKey, strconv.Itoa(maxCheckInfraRetries)); err != nil {
		t.Fatalf("prime infra budget: %v", err)
	}

	result, err := processRalphControl(store, mustGet(t, store, control.ID), ProcessOptions{CityPath: cityPath})
	if err != nil {
		t.Fatalf("processRalphControl: %v", err)
	}
	if !result.Processed || result.Action != "fail" {
		t.Fatalf("result = %+v, want processed fail once the infra budget is spent", result)
	}
}
