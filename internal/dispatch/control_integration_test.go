package dispatch

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/honki12345/plasma-city/internal/beadmeta"
	"github.com/honki12345/plasma-city/internal/beads"
	"github.com/honki12345/plasma-city/internal/config"
	"github.com/honki12345/plasma-city/internal/formula"
	"github.com/honki12345/plasma-city/internal/session"
)

// ---------------------------------------------------------------------------
// Integration tests: full retry/ralph lifecycle through processRetryControl
// and processRalphControl, including molecule.Attach for spawning attempts.
// ---------------------------------------------------------------------------

// makeRetryControl creates a workflow root + retry control bead with frozen step spec.
func makeRetryControl(t *testing.T, store beads.Store, stepRef string, spec *formula.Step, maxAttempts int) (root, control beads.Bead) {
	t.Helper()
	specJSON, err := json.Marshal(spec)
	if err != nil {
		t.Fatalf("marshal step spec: %v", err)
	}
	root = mustCreate(t, store, beads.Bead{
		Title:    "workflow",
		Metadata: map[string]string{"pc.kind": "workflow"},
	})
	control = mustCreate(t, store, beads.Bead{
		Title: spec.Title + " (retry)",
		Metadata: map[string]string{
			"pc.kind":             "retry",
			"pc.root_bead_id":     root.ID,
			"pc.step_ref":         stepRef,
			"pc.step_id":          spec.ID,
			"pc.max_attempts":     strconv.Itoa(maxAttempts),
			"pc.on_exhausted":     "hard_fail",
			"pc.source_step_spec": string(specJSON),
			"pc.control_epoch":    "1",
		},
	})
	return
}

// makeAttemptBead creates and closes an attempt bead with the given outcome metadata.
func makeAttemptBead(t *testing.T, store beads.Store, rootID, stepRef string, attemptNum int, meta map[string]string) beads.Bead {
	t.Helper()
	baseMeta := map[string]string{
		"pc.root_bead_id": rootID,
		"pc.step_ref":     stepRef,
		"pc.attempt":      strconv.Itoa(attemptNum),
	}
	for k, v := range meta {
		baseMeta[k] = v
	}
	b := mustCreate(t, store, beads.Bead{
		Title:    "attempt " + strconv.Itoa(attemptNum),
		Metadata: baseMeta,
	})
	mustClose(t, store, b.ID)
	return b
}

// TestSpawnNextAttemptPreservesTopLevelStepContract guards the frozen-spec to
// molecule.Attach boundary used by both retry and Ralph controls. A regenerated
// top-level attempt must carry the same worker task and formula-owned contract
// metadata as the source step; otherwise the worker is launched with no task.
func TestSpawnNextAttemptPreservesTopLevelStepContract(t *testing.T) {
	t.Parallel()

	const (
		description = "Read the prior failure, repair the canonical artifact, and report the result."
		resultPath  = ".pc/artifacts/run/delivery/requirements.md"
	)

	tests := []struct {
		name      string
		kind      string
		stepRef   string
		attemptID func(int) string
		configure func(*formula.Step)
	}{
		{
			name:    "retry",
			kind:    beadmeta.KindRetry,
			stepRef: "mol-test.requirements",
			attemptID: func(attempt int) string {
				return "mol-test.requirements.attempt." + strconv.Itoa(attempt)
			},
			configure: func(step *formula.Step) {
				step.Retry = &formula.RetrySpec{MaxAttempts: 3}
			},
		},
		{
			name:    "ralph",
			kind:    beadmeta.KindRalph,
			stepRef: "mol-test.requirements-loop",
			attemptID: func(attempt int) string {
				return "mol-test.requirements-loop.iteration." + strconv.Itoa(attempt)
			},
			configure: func(step *formula.Step) {
				step.Ralph = &formula.RalphSpec{MaxAttempts: 3}
			},
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			for _, attempt := range []int{2, 3} {
				t.Run("attempt_"+strconv.Itoa(attempt), func(t *testing.T) {
					t.Parallel()
					store := beads.NewMemStore()
					step := &formula.Step{
						ID:          "requirements",
						Title:       "Write requirements",
						Description: description,
						Type:        "task",
						Metadata: map[string]string{
							"pc.result_contract":   "pc.build.requirements.v1",
							"pc.requirements_path": resultPath,
						},
					}
					tc.configure(step)

					specJSON, err := json.Marshal(step)
					if err != nil {
						t.Fatalf("marshal frozen step spec: %v", err)
					}
					root := mustCreate(t, store, beads.Bead{
						Title:    "workflow",
						Metadata: map[string]string{beadmeta.KindMetadataKey: beadmeta.KindWorkflow},
					})
					control := mustCreate(t, store, beads.Bead{
						Title: "requirements control",
						Metadata: map[string]string{
							beadmeta.KindMetadataKey:           tc.kind,
							beadmeta.RootBeadIDMetadataKey:     root.ID,
							beadmeta.StepRefMetadataKey:        tc.stepRef,
							beadmeta.StepIDMetadataKey:         step.ID,
							beadmeta.SourceStepSpecMetadataKey: string(specJSON),
							beadmeta.ControlEpochMetadataKey:   "1",
						},
					})

					if err := spawnNextAttempt(t.Context(), store, control, attempt, ProcessOptions{}); err != nil {
						t.Fatalf("spawnNextAttempt: %v", err)
					}

					got := findAttemptByRef(t, store, root.ID, tc.attemptID(attempt))
					if got.Description != description {
						t.Fatalf("description = %q, want frozen task %q", got.Description, description)
					}
					if got.Metadata["pc.result_contract"] != "pc.build.requirements.v1" {
						t.Fatalf("pc.result_contract = %q, want preserved", got.Metadata["pc.result_contract"])
					}
					if got.Metadata["pc.requirements_path"] != resultPath {
						t.Fatalf("pc.requirements_path = %q, want %q", got.Metadata["pc.requirements_path"], resultPath)
					}
				})
			}
		})
	}
}

// TestRetryLifecycleTransientThenPass exercises the full lifecycle:
// attempt 1 fails transient → processRetryControl spawns attempt 2 via Attach →
// attempt 2 passes → processRetryControl closes control as pass.
func TestRetryLifecycleTransientThenPass(t *testing.T) {
	t.Parallel()
	store := beads.NewMemStore()

	spec := &formula.Step{
		ID:    "review",
		Title: "Review",
		Type:  "task",
		Retry: &formula.RetrySpec{MaxAttempts: 3},
	}
	root, control := makeRetryControl(t, store, "mol-test.review", spec, 3)

	// --- Attempt 1: transient failure ---
	attempt1 := makeAttemptBead(t, store, root.ID, "mol-test.review.attempt.1", 1, map[string]string{
		"pc.outcome":        "fail",
		"pc.failure_class":  "transient",
		"pc.failure_reason": "rate_limited",
	})
	mustDep(t, store, control.ID, attempt1.ID, "blocks")

	result, err := processRetryControl(store, mustGet(t, store, control.ID), ProcessOptions{})
	if err != nil {
		t.Fatalf("processRetryControl attempt 1: %v", err)
	}
	if result.Action != "retry" {
		t.Fatalf("attempt 1 action = %q, want retry", result.Action)
	}

	// Control should still be open, epoch advanced.
	controlAfter1 := mustGet(t, store, control.ID)
	if controlAfter1.Status != "open" {
		t.Fatalf("control status after attempt 1 = %q, want open", controlAfter1.Status)
	}
	if controlAfter1.Metadata["pc.control_epoch"] != "2" {
		t.Fatalf("epoch after attempt 1 = %q, want 2", controlAfter1.Metadata["pc.control_epoch"])
	}

	// Attach should have created attempt 2 beads in the store.
	// Find attempt 2 by step_ref pattern.
	attempt2 := findAttemptByRef(t, store, root.ID, "mol-test.review.attempt.2")
	if attempt2.ID == "" {
		t.Fatal("attempt 2 was not created by Attach")
	}
	if attempt2.Metadata["pc.attempt"] != "2" {
		t.Fatalf("attempt 2 pc.attempt = %q, want 2", attempt2.Metadata["pc.attempt"])
	}
	if attempt2.Metadata["pc.root_bead_id"] != root.ID {
		t.Fatalf("attempt 2 pc.root_bead_id = %q, want %q", attempt2.Metadata["pc.root_bead_id"], root.ID)
	}

	// --- Attempt 2: pass ---
	// Close attempt 2 with pass outcome.
	if err := store.SetMetadataBatch(attempt2.ID, map[string]string{
		"pc.outcome":     "pass",
		"pc.output_json": `{"verdict":"approved"}`,
	}); err != nil {
		t.Fatalf("set attempt 2 metadata: %v", err)
	}
	mustClose(t, store, attempt2.ID)

	// Process control again — should see attempt 2 passed.
	result2, err := processRetryControl(store, mustGet(t, store, control.ID), ProcessOptions{})
	if err != nil {
		t.Fatalf("processRetryControl attempt 2: %v", err)
	}
	if result2.Action != "pass" {
		t.Fatalf("attempt 2 action = %q, want pass", result2.Action)
	}

	// Control should be closed with pass outcome and propagated output.
	controlFinal := mustGet(t, store, control.ID)
	if controlFinal.Status != "closed" {
		t.Fatalf("control final status = %q, want closed", controlFinal.Status)
	}
	if controlFinal.Metadata["pc.outcome"] != "pass" {
		t.Fatalf("control outcome = %q, want pass", controlFinal.Metadata["pc.outcome"])
	}
	if controlFinal.Metadata["pc.output_json"] != `{"verdict":"approved"}` {
		t.Fatalf("control output_json = %q, want propagated", controlFinal.Metadata["pc.output_json"])
	}

	// Attempt log should have 2 entries.
	var log []map[string]string
	if err := json.Unmarshal([]byte(controlFinal.Metadata["pc.attempt_log"]), &log); err != nil {
		t.Fatalf("unmarshal attempt_log: %v", err)
	}
	if len(log) != 2 {
		t.Fatalf("attempt_log entries = %d, want 2", len(log))
	}
	if log[0]["outcome"] != "transient" || log[0]["action"] != "retry" {
		t.Errorf("log[0] = %v, want transient/retry", log[0])
	}
	if log[1]["outcome"] != "pass" || log[1]["action"] != "close" {
		t.Errorf("log[1] = %v, want pass/close", log[1])
	}
}

// TestRetryLifecycleAttachedAttemptExemptFromFalseScopeAbort reproduces
// pc-yydp6f end to end: an Attach-spawned retry attempt that bare-closes with
// a typed deliverable disposition (no flat pc.outcome) must carry
// pc.logical_bead_id so isRetryAttemptSubject recognizes it, both at the
// scope-check that blocks directly on the attempt bead and at
// workflow-finalize's root-wide terminal-abort-scope scan. Without the fix,
// buildAttemptRecipe stamped pc.control_for but not pc.logical_bead_id, so a
// passing attempt with an abort_scope step and no flat outcome was
// misclassified as a terminal failure and falsely aborted the scope /
// failed the workflow despite the logical retry closing pass.
func TestRetryLifecycleAttachedAttemptExemptFromFalseScopeAbort(t *testing.T) {
	t.Parallel()
	store := beads.NewMemStore()

	spec := &formula.Step{
		ID:    "review",
		Title: "Review",
		Type:  "task",
		Retry: &formula.RetrySpec{MaxAttempts: 3},
		Metadata: map[string]string{
			"pc.on_fail": "abort_scope",
		},
	}
	root, control := makeRetryControl(t, store, "mol-scoped-work.review", spec, 3)

	// --- Attempt 1: transient failure, spawns attempt 2 via Attach ---
	attempt1 := makeAttemptBead(t, store, root.ID, "mol-scoped-work.review.attempt.1", 1, map[string]string{
		"pc.outcome":        "fail",
		"pc.failure_class":  "transient",
		"pc.failure_reason": "rate_limited",
	})
	mustDep(t, store, control.ID, attempt1.ID, "blocks")

	result1, err := processRetryControl(store, mustGet(t, store, control.ID), ProcessOptions{})
	if err != nil {
		t.Fatalf("processRetryControl attempt 1: %v", err)
	}
	if result1.Action != "retry" {
		t.Fatalf("attempt 1 action = %q, want retry", result1.Action)
	}

	attempt2 := findAttemptByRef(t, store, root.ID, "mol-scoped-work.review.attempt.2")
	if attempt2.ID == "" {
		t.Fatal("attempt 2 was not created by Attach")
	}
	if attempt2.Metadata["pc.on_fail"] != "abort_scope" {
		t.Fatalf("attempt 2 pc.on_fail = %q, want abort_scope propagated from frozen step spec", attempt2.Metadata["pc.on_fail"])
	}
	// This is the regression guard: buildAttemptRecipe must stamp
	// pc.logical_bead_id alongside pc.control_for so isRetryAttemptSubject
	// recognizes this attempt root as retry-managed.
	if attempt2.Metadata["pc.logical_bead_id"] != control.ID {
		t.Fatalf("attempt 2 pc.logical_bead_id = %q, want %q (control ID)", attempt2.Metadata["pc.logical_bead_id"], control.ID)
	}

	// --- Attempt 2: deliverable pass, bare-closed (no flat pc.outcome) ---
	// pc-outcome-close records work_id = the closed bead's own ID and does
	// not set a flat pc.outcome; the disposition envelope is the only
	// record of the passing verdict.
	disposition := fmt.Sprintf(`{"contract_version":1,"disposition":"deliverable","work_id":%q,"recorded_by":"formula-step","reason":"done","producer":"formula-step"}`, attempt2.ID)
	if err := store.SetMetadata(attempt2.ID, "pc.coordinator_outcome.producer_disposition", disposition); err != nil {
		t.Fatalf("set producer_disposition: %v", err)
	}
	mustClose(t, store, attempt2.ID)

	result2, err := processRetryControl(store, mustGet(t, store, control.ID), ProcessOptions{})
	if err != nil {
		t.Fatalf("processRetryControl attempt 2: %v", err)
	}
	if result2.Action != "pass" {
		t.Fatalf("attempt 2 action = %q, want pass", result2.Action)
	}
	controlFinal := mustGet(t, store, control.ID)
	if controlFinal.Status != "closed" || controlFinal.Metadata["pc.outcome"] != "pass" {
		t.Fatalf("control = status %q outcome %q, want closed/pass", controlFinal.Status, controlFinal.Metadata["pc.outcome"])
	}

	// --- Scope check blocks directly on the attempt bead, mirroring the
	// bug's exact wiring (scope-check -> attempt root, not the logical
	// retry control). A downstream "submission" sibling remains open. ---
	const scopeRef = "mol-scoped-work"
	scopeBody := mustCreate(t, store, beads.Bead{
		Title: "scoped work body",
		Metadata: map[string]string{
			"pc.kind":         "scope",
			"pc.scope_role":   "body",
			"pc.root_bead_id": root.ID,
			"pc.scope_ref":    scopeRef,
		},
	})
	submission := mustCreate(t, store, beads.Bead{
		Title: "submission",
		Metadata: map[string]string{
			"pc.root_bead_id": root.ID,
			"pc.scope_ref":    scopeRef,
			"pc.step_ref":     scopeRef + ".submission",
		},
	})
	scopeCheck := mustCreate(t, store, beads.Bead{
		Title: "scope check",
		Metadata: map[string]string{
			"pc.kind":         "scope-check",
			"pc.root_bead_id": root.ID,
			"pc.scope_ref":    scopeRef,
		},
	})
	mustDep(t, store, scopeCheck.ID, attempt2.ID, "blocks")

	scResult, err := processScopeCheck(store, mustGet(t, store, scopeCheck.ID), ProcessOptions{})
	if err != nil {
		t.Fatalf("processScopeCheck: %v", err)
	}
	if !scResult.Processed || scResult.Action != "continue" {
		t.Fatalf("scope-check result = %+v, want processed continue (no false abort)", scResult)
	}
	if scResult.Skipped != 0 {
		t.Fatalf("scope-check skipped = %d, want 0 (no siblings skipped)", scResult.Skipped)
	}
	submissionAfterScopeCheck := mustGet(t, store, submission.ID)
	if submissionAfterScopeCheck.Status != "open" {
		t.Fatalf("submission status = %q after scope-check, want open (not skipped)", submissionAfterScopeCheck.Status)
	}
	scopeBodyAfterScopeCheck := mustGet(t, store, scopeBody.ID)
	if scopeBodyAfterScopeCheck.Status != "open" {
		t.Fatalf("scope body status = %q after scope-check, want open (scope not aborted or prematurely closed)", scopeBodyAfterScopeCheck.Status)
	}

	// --- Submission completes normally, then workflow-finalize must pass,
	// proving the fix also prevents workflowRootHasTerminalAbortScopeFailure
	// from downgrading the workflow outcome due to attempt 2's bare close. ---
	if err := store.SetMetadata(submission.ID, "pc.outcome", "pass"); err != nil {
		t.Fatalf("set submission outcome: %v", err)
	}
	mustClose(t, store, submission.ID)

	finalizer := mustCreate(t, store, beads.Bead{
		Title: "Finalize workflow",
		Metadata: map[string]string{
			"pc.kind":         "workflow-finalize",
			"pc.root_bead_id": root.ID,
		},
	})
	mustDep(t, store, finalizer.ID, control.ID, "blocks")
	mustDep(t, store, finalizer.ID, submission.ID, "blocks")

	finalResult, err := ProcessControl(store, mustGet(t, store, finalizer.ID), ProcessOptions{})
	if err != nil {
		t.Fatalf("ProcessControl(workflow-finalize): %v", err)
	}
	if !finalResult.Processed || finalResult.Action != "workflow-pass" {
		t.Fatalf("workflow-finalize result = %+v, want processed workflow-pass", finalResult)
	}
	rootAfter := mustGet(t, store, root.ID)
	if rootAfter.Status != "closed" || rootAfter.Metadata["pc.outcome"] != "pass" {
		t.Fatalf("workflow root = status %q outcome %q, want closed/pass", rootAfter.Status, rootAfter.Metadata["pc.outcome"])
	}
}

func TestRetryLifecycleRequiredOutputMissingDoesNotPass(t *testing.T) {
	t.Parallel()
	store := beads.NewMemStore()

	spec := &formula.Step{
		ID:    "prepare-items",
		Title: "Prepare Items",
		Type:  "task",
		Retry: &formula.RetrySpec{MaxAttempts: 2},
	}
	root, control := makeRetryControl(t, store, "mol-test.prepare-items", spec, 2)

	attempt1 := makeAttemptBead(t, store, root.ID, "mol-test.prepare-items.attempt.1", 1, map[string]string{
		"pc.outcome":              "pass",
		"pc.output_json_required": "true",
	})
	mustDep(t, store, control.ID, attempt1.ID, "blocks")

	result, err := processRetryControl(store, mustGet(t, store, control.ID), ProcessOptions{})
	if err != nil {
		t.Fatalf("processRetryControl attempt 1: %v", err)
	}
	if result.Action != "retry" {
		t.Fatalf("attempt 1 action = %q, want retry", result.Action)
	}

	attempt2 := findAttemptByRef(t, store, root.ID, "mol-test.prepare-items.attempt.2")
	if attempt2.ID == "" {
		t.Fatal("attempt 2 was not created by Attach")
	}
	if err := store.SetMetadataBatch(attempt2.ID, map[string]string{
		"pc.outcome":              "pass",
		"pc.output_json_required": "true",
	}); err != nil {
		t.Fatalf("set attempt 2 metadata: %v", err)
	}
	mustClose(t, store, attempt2.ID)

	result2, err := processRetryControl(store, mustGet(t, store, control.ID), ProcessOptions{})
	if err != nil {
		t.Fatalf("processRetryControl attempt 2: %v", err)
	}
	if result2.Action != "fail" {
		t.Fatalf("attempt 2 action = %q, want fail", result2.Action)
	}

	controlFinal := mustGet(t, store, control.ID)
	if controlFinal.Status != "closed" {
		t.Fatalf("control final status = %q, want closed", controlFinal.Status)
	}
	if controlFinal.Metadata["pc.outcome"] != "fail" {
		t.Fatalf("control outcome = %q, want fail", controlFinal.Metadata["pc.outcome"])
	}
	if controlFinal.Metadata["pc.failure_reason"] != "missing_required_output_json" {
		t.Fatalf("control failure_reason = %q, want missing_required_output_json", controlFinal.Metadata["pc.failure_reason"])
	}
	if controlFinal.Metadata["pc.output_json"] != "" {
		t.Fatalf("control output_json = %q, want empty", controlFinal.Metadata["pc.output_json"])
	}
}

// TestRetryLifecycleExhaustion exercises: attempt 1 fails → retry →
// attempt 2 fails → retry → attempt 3 fails → exhausted (hard_fail).
func TestRetryLifecycleExhaustion(t *testing.T) {
	t.Parallel()
	store := beads.NewMemStore()

	spec := &formula.Step{
		ID:    "deploy",
		Title: "Deploy",
		Type:  "task",
		Retry: &formula.RetrySpec{MaxAttempts: 3},
	}
	root, control := makeRetryControl(t, store, "mol-test.deploy", spec, 3)

	// --- Attempt 1: transient ---
	attempt1 := makeAttemptBead(t, store, root.ID, "mol-test.deploy.attempt.1", 1, map[string]string{
		"pc.outcome":        "fail",
		"pc.failure_class":  "transient",
		"pc.failure_reason": "timeout",
	})
	mustDep(t, store, control.ID, attempt1.ID, "blocks")

	result1, err := processRetryControl(store, mustGet(t, store, control.ID), ProcessOptions{})
	if err != nil {
		t.Fatalf("round 1: %v", err)
	}
	if result1.Action != "retry" {
		t.Fatalf("round 1 action = %q, want retry", result1.Action)
	}

	// --- Attempt 2: transient ---
	attempt2 := findAttemptByRef(t, store, root.ID, "mol-test.deploy.attempt.2")
	if err := store.SetMetadataBatch(attempt2.ID, map[string]string{
		"pc.outcome":        "fail",
		"pc.failure_class":  "transient",
		"pc.failure_reason": "network_error",
	}); err != nil {
		t.Fatalf("set attempt 2 meta: %v", err)
	}
	mustClose(t, store, attempt2.ID)

	result2, err := processRetryControl(store, mustGet(t, store, control.ID), ProcessOptions{})
	if err != nil {
		t.Fatalf("round 2: %v", err)
	}
	if result2.Action != "retry" {
		t.Fatalf("round 2 action = %q, want retry", result2.Action)
	}

	// --- Attempt 3: transient (exhausted) ---
	attempt3 := findAttemptByRef(t, store, root.ID, "mol-test.deploy.attempt.3")
	if err := store.SetMetadataBatch(attempt3.ID, map[string]string{
		"pc.outcome":        "fail",
		"pc.failure_class":  "transient",
		"pc.failure_reason": "still_broken",
	}); err != nil {
		t.Fatalf("set attempt 3 meta: %v", err)
	}
	mustClose(t, store, attempt3.ID)

	result3, err := processRetryControl(store, mustGet(t, store, control.ID), ProcessOptions{})
	if err != nil {
		t.Fatalf("round 3: %v", err)
	}
	if result3.Action != "fail" {
		t.Fatalf("round 3 action = %q, want fail (exhausted)", result3.Action)
	}

	// Control should be closed with fail + hard_fail disposition.
	controlFinal := mustGet(t, store, control.ID)
	if controlFinal.Status != "closed" {
		t.Fatalf("control status = %q, want closed", controlFinal.Status)
	}
	if controlFinal.Metadata["pc.outcome"] != "fail" {
		t.Fatalf("control outcome = %q, want fail", controlFinal.Metadata["pc.outcome"])
	}
	if controlFinal.Metadata["pc.final_disposition"] != "hard_fail" {
		t.Fatalf("disposition = %q, want hard_fail", controlFinal.Metadata["pc.final_disposition"])
	}

	// Attempt log should have 3 entries.
	var log []map[string]string
	if err := json.Unmarshal([]byte(controlFinal.Metadata["pc.attempt_log"]), &log); err != nil {
		t.Fatalf("unmarshal attempt_log: %v", err)
	}
	if len(log) != 3 {
		t.Fatalf("attempt_log entries = %d, want 3", len(log))
	}
}

// TestRetryLifecycleEpochAdvancesPerAttempt verifies that each retry
// Attach increments the epoch, preventing stale controllers from acting.
func TestRetryLifecycleEpochAdvancesPerAttempt(t *testing.T) {
	t.Parallel()
	store := beads.NewMemStore()

	spec := &formula.Step{
		ID:    "build",
		Title: "Build",
		Type:  "task",
		Retry: &formula.RetrySpec{MaxAttempts: 5},
	}
	root, control := makeRetryControl(t, store, "mol-test.build", spec, 5)

	// Create and fail 3 attempts, checking epoch each time.
	for i := 1; i <= 3; i++ {
		ref := "mol-test.build.attempt." + strconv.Itoa(i)
		if i == 1 {
			// First attempt created manually (compiler would normally do this).
			attempt := makeAttemptBead(t, store, root.ID, ref, i, map[string]string{
				"pc.outcome":        "fail",
				"pc.failure_class":  "transient",
				"pc.failure_reason": "flaky",
			})
			mustDep(t, store, control.ID, attempt.ID, "blocks")
		} else {
			// Subsequent attempts created by Attach — find and fail them.
			attempt := findAttemptByRef(t, store, root.ID, ref)
			if attempt.ID == "" {
				t.Fatalf("attempt %d not found", i)
			}
			if err := store.SetMetadataBatch(attempt.ID, map[string]string{
				"pc.outcome":        "fail",
				"pc.failure_class":  "transient",
				"pc.failure_reason": "flaky",
			}); err != nil {
				t.Fatalf("set attempt %d meta: %v", i, err)
			}
			mustClose(t, store, attempt.ID)
		}

		_, err := processRetryControl(store, mustGet(t, store, control.ID), ProcessOptions{})
		if err != nil {
			t.Fatalf("processRetryControl round %d: %v", i, err)
		}

		expectedEpoch := strconv.Itoa(i + 1)
		actual := mustGet(t, store, control.ID).Metadata["pc.control_epoch"]
		if actual != expectedEpoch {
			t.Fatalf("epoch after round %d = %q, want %q", i, actual, expectedEpoch)
		}
	}
}

// TestBuildAttemptRecipeEnrichesNestedRetryChildren verifies that
// buildAttemptRecipe propagates pc.kind, pc.source_step_spec,
// pc.control_epoch, pc.max_attempts for nested retry children.
func TestBuildAttemptRecipeEnrichesNestedRetryChildren(t *testing.T) {
	t.Parallel()

	step := &formula.Step{
		ID:    "self-review",
		Title: "Self Review",
		Type:  "task",
		Ralph: &formula.RalphSpec{MaxAttempts: 5},
		Children: []*formula.Step{
			{
				ID:    "review-code",
				Title: "Review Code",
				Type:  "task",
				Retry: &formula.RetrySpec{MaxAttempts: 3, OnExhausted: "soft_fail"},
			},
			{
				ID:    "apply-fixes",
				Title: "Apply Fixes",
				Type:  "task",
				Needs: []string{"review-code"},
			},
		},
	}

	control := beads.Bead{
		ID: "pc-1",
		Metadata: map[string]string{
			"pc.step_id":  "self-review",
			"pc.step_ref": "mol-demo.self-review",
		},
	}

	recipe := buildAttemptRecipe(step, control, 2)

	// Should have 6 steps: scope root + 2 children + 1 spec bead + 2 scope-checks.
	if len(recipe.Steps) != 6 {
		t.Fatalf("steps = %d, want 6", len(recipe.Steps))
	}

	// Find the review-code child step.
	var reviewStep *formula.RecipeStep
	var specStep *formula.RecipeStep
	var reviewScopeCheck *formula.RecipeStep
	var applyScopeCheck *formula.RecipeStep
	for i := range recipe.Steps {
		if recipe.Steps[i].ID == "mol-demo.self-review.iteration.2.review-code" {
			reviewStep = &recipe.Steps[i]
		}
		if recipe.Steps[i].ID == "mol-demo.self-review.iteration.2.review-code.spec" {
			specStep = &recipe.Steps[i]
		}
		if recipe.Steps[i].ID == "mol-demo.self-review.iteration.2.review-code-scope-check" {
			reviewScopeCheck = &recipe.Steps[i]
		}
		if recipe.Steps[i].ID == "mol-demo.self-review.iteration.2.apply-fixes-scope-check" {
			applyScopeCheck = &recipe.Steps[i]
		}
	}
	if reviewStep == nil {
		t.Fatal("review-code child step not found in recipe")
	}

	// Should have retry-specific metadata.
	if reviewStep.Metadata["pc.kind"] != "retry" {
		t.Errorf("review-code pc.kind = %q, want retry", reviewStep.Metadata["pc.kind"])
	}
	if reviewStep.Metadata["pc.max_attempts"] != "3" {
		t.Errorf("review-code pc.max_attempts = %q, want 3", reviewStep.Metadata["pc.max_attempts"])
	}
	if reviewStep.Metadata["pc.control_epoch"] != "1" {
		t.Errorf("review-code pc.control_epoch = %q, want 1", reviewStep.Metadata["pc.control_epoch"])
	}
	if reviewStep.Metadata["pc.on_exhausted"] != "soft_fail" {
		t.Errorf("review-code pc.on_exhausted = %q, want soft_fail", reviewStep.Metadata["pc.on_exhausted"])
	}

	// Frozen step spec stored as a separate spec bead.
	if specStep == nil {
		t.Fatal("review-code.spec bead not found in recipe")
	}
	if reviewScopeCheck == nil {
		t.Fatal("review-code scope-check bead not found in recipe")
	}
	if applyScopeCheck == nil {
		t.Fatal("apply-fixes scope-check bead not found in recipe")
	}
	if specStep.Metadata["pc.kind"] != "spec" {
		t.Errorf("spec pc.kind = %q, want spec", specStep.Metadata["pc.kind"])
	}
	if reviewScopeCheck.Metadata["pc.kind"] != "scope-check" {
		t.Errorf("review-code scope-check pc.kind = %q, want scope-check", reviewScopeCheck.Metadata["pc.kind"])
	}
	if applyScopeCheck.Metadata["pc.kind"] != "scope-check" {
		t.Errorf("apply-fixes scope-check pc.kind = %q, want scope-check", applyScopeCheck.Metadata["pc.kind"])
	}
	var frozenSpec formula.Step
	if err := json.Unmarshal([]byte(specStep.Description), &frozenSpec); err != nil {
		t.Fatalf("unmarshal frozen spec: %v", err)
	}
	if frozenSpec.ID != "review-code" {
		t.Errorf("frozen spec ID = %q, want review-code", frozenSpec.ID)
	}
	if frozenSpec.Retry == nil || frozenSpec.Retry.MaxAttempts != 3 {
		t.Errorf("frozen spec retry = %+v, want MaxAttempts=3", frozenSpec.Retry)
	}
}

// TestBuildAttemptRecipeEnrichesNestedRalphChildren verifies that
// buildAttemptRecipe propagates pc.kind, pc.check_*, and a spec bead
// for nested ralph children.
func TestBuildAttemptRecipeEnrichesNestedRalphChildren(t *testing.T) {
	t.Parallel()

	step := &formula.Step{
		ID:    "converge",
		Title: "Converge",
		Type:  "task",
		Ralph: &formula.RalphSpec{MaxAttempts: 5},
		Children: []*formula.Step{
			{
				ID:      "inner-converge",
				Title:   "Inner Converge",
				Type:    "task",
				Timeout: "2m",
				Ralph: &formula.RalphSpec{
					MaxAttempts: 3,
					Check: &formula.RalphCheckSpec{
						Mode:    "script",
						Path:    "/tmp/check.sh",
						Timeout: "30s",
					},
				},
			},
		},
	}

	control := beads.Bead{
		ID: "pc-1",
		Metadata: map[string]string{
			"pc.step_id":  "converge",
			"pc.step_ref": "mol-test.converge",
		},
	}

	recipe := buildAttemptRecipe(step, control, 1)

	// Find the inner-converge child.
	var innerStep *formula.RecipeStep
	for i := range recipe.Steps {
		if recipe.Steps[i].ID == "mol-test.converge.iteration.1.inner-converge" {
			innerStep = &recipe.Steps[i]
			break
		}
	}
	if innerStep == nil {
		t.Fatal("inner-converge child step not found")
	}

	if innerStep.Metadata["pc.kind"] != "ralph" {
		t.Errorf("inner pc.kind = %q, want ralph", innerStep.Metadata["pc.kind"])
	}
	if innerStep.Metadata["pc.max_attempts"] != "3" {
		t.Errorf("inner pc.max_attempts = %q, want 3", innerStep.Metadata["pc.max_attempts"])
	}
	if innerStep.Metadata["pc.check_mode"] != "script" {
		t.Errorf("inner pc.check_mode = %q, want script", innerStep.Metadata["pc.check_mode"])
	}
	if innerStep.Metadata["pc.check_path"] != "/tmp/check.sh" {
		t.Errorf("inner pc.check_path = %q, want /tmp/check.sh", innerStep.Metadata["pc.check_path"])
	}
	if innerStep.Metadata["pc.check_timeout"] != "30s" {
		t.Errorf("inner pc.check_timeout = %q, want 30s", innerStep.Metadata["pc.check_timeout"])
	}
	if innerStep.Metadata["pc.step_timeout"] != "2m" {
		t.Errorf("inner pc.step_timeout = %q, want 2m", innerStep.Metadata["pc.step_timeout"])
	}
	// Frozen step spec stored as a separate spec bead.
	var innerSpecStep *formula.RecipeStep
	for i := range recipe.Steps {
		if recipe.Steps[i].ID == "mol-test.converge.iteration.1.inner-converge.spec" {
			innerSpecStep = &recipe.Steps[i]
			break
		}
	}
	if innerSpecStep == nil {
		t.Error("inner missing spec bead for frozen step spec")
	} else if innerSpecStep.Metadata["pc.kind"] != "spec" {
		t.Errorf("inner spec pc.kind = %q, want spec", innerSpecStep.Metadata["pc.kind"])
	}
}

// TestSpawnNextAttemptPropagatesRoutingMetadata verifies that
// spawnNextAttempt stamps pc.routed_to metadata from pc.execution_routed_to.
func TestSpawnNextAttemptPropagatesRoutingMetadata(t *testing.T) {
	t.Parallel()
	store := beads.NewMemStore()

	spec := &formula.Step{
		ID:    "lint",
		Title: "Lint",
		Type:  "task",
		Retry: &formula.RetrySpec{MaxAttempts: 3},
	}
	specJSON, _ := json.Marshal(spec)

	root := mustCreate(t, store, beads.Bead{
		Title:    "workflow",
		Metadata: map[string]string{"pc.kind": "workflow"},
	})
	control := mustCreate(t, store, beads.Bead{
		Title: "lint retry",
		Metadata: map[string]string{
			"pc.kind":                "retry",
			"pc.root_bead_id":        root.ID,
			"pc.step_ref":            "mol-test.lint",
			"pc.step_id":             "lint",
			"pc.max_attempts":        "3",
			"pc.source_step_spec":    string(specJSON),
			"pc.control_epoch":       "1",
			"pc.execution_routed_to": "polecat",
		},
	})

	// Create attempt 1 (manually, simulating compiler).
	attempt1 := makeAttemptBead(t, store, root.ID, "mol-test.lint.attempt.1", 1, map[string]string{
		"pc.outcome":        "fail",
		"pc.failure_class":  "transient",
		"pc.failure_reason": "timeout",
	})
	mustDep(t, store, control.ID, attempt1.ID, "blocks")

	// Process — should spawn attempt 2 with routing labels.
	_, err := processRetryControl(store, mustGet(t, store, control.ID), ProcessOptions{})
	if err != nil {
		t.Fatalf("processRetryControl: %v", err)
	}

	// Find attempt 2 and check its labels.
	attempt2 := findAttemptByRef(t, store, root.ID, "mol-test.lint.attempt.2")
	if attempt2.ID == "" {
		t.Fatal("attempt 2 not created")
	}

	// Check routing metadata.
	if attempt2.Metadata["pc.execution_routed_to"] != "polecat" {
		t.Errorf("attempt 2 pc.execution_routed_to = %q, want polecat", attempt2.Metadata["pc.execution_routed_to"])
	}
	if attempt2.Metadata["pc.routed_to"] != "polecat" {
		t.Errorf("attempt 2 pc.routed_to = %q, want polecat", attempt2.Metadata["pc.routed_to"])
	}

	for _, l := range attempt2.Labels {
		if l == "pool:polecat" {
			t.Errorf("attempt 2 labels = %v, should not contain legacy pool label", attempt2.Labels)
		}
	}
}

// TestSpawnNextAttemptRigScopedOneShotRetryPreservesRouteAndIndependence
// reproduces the production defect where a graphv2 retry-controlled step's
// re-attempt loses its rig qualifier and stays pinned to session affinity.
//
// A nested/runtime-created retry control bead (unlike a top-level control
// decorated at compile time by graphroute) never gets pc.execution_routed_to
// stamped — only pc.execution_rig_context is backfilled onto it. When such a
// control spawns a re-attempt for a step whose pc.run_target is a bare
// (unscoped) rig-template agent name, applyAttemptStepRoute has no execution
// route to qualify against and never falls back to the rig context it does
// have, so the re-attempt's pc.routed_to is stamped unscoped — invisible to
// the rig-scoped pool. The same re-attempt also carries stale
// pc.session_affinity/pc.continuation_group from the frozen step spec, which
// pins it to a session that a one-shot runtime already exited.
func TestSpawnNextAttemptRigScopedOneShotRetryPreservesRouteAndIndependence(t *testing.T) {
	t.Parallel()

	cityPath := t.TempDir()
	if err := os.WriteFile(filepath.Join(cityPath, "city.toml"), []byte(`
[workspace]
name = "test-city"

[daemon]
formula_v2 = true

[[rigs]]
name = "fable-nomad"
path = "/tmp/fable-nomad"

[[agent]]
name = "claude-sonnet-one-shot"
dir = "fable-nomad"
lifecycle = "one_shot"
max_active_sessions = 2

[[agent]]
name = "control-dispatcher"
max_active_sessions = 1

[[agent]]
name = "control-dispatcher"
dir = "fable-nomad"
max_active_sessions = 1
`), 0o644); err != nil {
		t.Fatalf("write city.toml: %v", err)
	}

	store := beads.NewMemStore()
	spec := &formula.Step{
		ID:    "run",
		Title: "Run",
		Type:  "task",
		Retry: &formula.RetrySpec{MaxAttempts: 3},
		Metadata: map[string]string{
			// A one-shot runtime does not survive between attempts, so any
			// prior session-pinning metadata baked into the frozen spec is
			// stale by the time a re-attempt is minted.
			"pc.session_affinity":   "require",
			"pc.continuation_group": "main",
			"pc.run_target":         "claude-sonnet-one-shot",
		},
	}
	specJSON, err := json.Marshal(spec)
	if err != nil {
		t.Fatalf("marshal step spec: %v", err)
	}

	root := mustCreate(t, store, beads.Bead{
		Title:    "workflow",
		Metadata: map[string]string{"pc.kind": "workflow"},
	})
	control := mustCreate(t, store, beads.Bead{
		Title: "run retry",
		Metadata: map[string]string{
			"pc.kind":             "retry",
			"pc.root_bead_id":     root.ID,
			"pc.step_ref":         "mol-test.run",
			"pc.step_id":          "run",
			"pc.max_attempts":     "3",
			"pc.source_step_spec": string(specJSON),
			"pc.control_epoch":    "1",
			// No pc.execution_routed_to: this models a nested retry control
			// minted at runtime by buildAttemptRecipe, which never stamps
			// this key (only compile-time graphroute decoration does).
			"pc.execution_rig_context": "fable-nomad",
		},
	})

	attempt1 := makeAttemptBead(t, store, root.ID, "mol-test.run.attempt.1", 1, map[string]string{
		"pc.outcome":        "fail",
		"pc.failure_class":  "transient",
		"pc.failure_reason": "timeout",
	})
	mustDep(t, store, control.ID, attempt1.ID, "blocks")

	if _, err := processRetryControl(store, mustGet(t, store, control.ID), ProcessOptions{CityPath: cityPath}); err != nil {
		t.Fatalf("processRetryControl: %v", err)
	}

	attempt2 := findAttemptByRef(t, store, root.ID, "mol-test.run.attempt.2")
	if attempt2.ID == "" {
		t.Fatal("attempt 2 not created")
	}

	if got, want := attempt2.Metadata["pc.routed_to"], "fable-nomad/claude-sonnet-one-shot"; got != want {
		t.Errorf("attempt 2 pc.routed_to = %q, want %q (rig qualifier lost)", got, want)
	}
	if got := attempt2.Metadata["pc.session_affinity"]; got != "" {
		t.Errorf("attempt 2 pc.session_affinity = %q, want unset for one_shot lifecycle target", got)
	}
	if got := attempt2.Metadata["pc.continuation_group"]; got != "" {
		t.Errorf("attempt 2 pc.continuation_group = %q, want unset for one_shot lifecycle target", got)
	}
}

func TestSpawnNextAttemptPreservesExplicitChildPoolRoutes(t *testing.T) {
	t.Parallel()

	cityPath := t.TempDir()
	if err := os.WriteFile(filepath.Join(cityPath, "city.toml"), []byte(`
[workspace]
name = "maintainer-city"
provider = "claude"

[providers.claude]
base = "builtin:claude"

[[agent]]
name = "claude"
dir = "plasmacity"

[agent.pool]
min = 0
max = -1

[[agent]]
name = "codex"
dir = "plasmacity"

[agent.pool]
min = 0
max = -1

[[agent]]
name = "control-dispatcher"
dir = "plasmacity"
max_active_sessions = 1
`), 0o644); err != nil {
		t.Fatalf("write city.toml: %v", err)
	}

	store := beads.NewMemStore()
	spec := &formula.Step{
		ID:    "review-loop",
		Title: "Review / fix loop",
		Type:  "task",
		Ralph: &formula.RalphSpec{MaxAttempts: 3},
		Children: []*formula.Step{
			{
				ID:    "review-claude",
				Title: "Code review: Claude",
				Type:  "task",
				Metadata: map[string]string{
					"pc.run_target": "plasmacity/claude",
				},
				Retry: &formula.RetrySpec{MaxAttempts: 3},
			},
			{
				ID:    "review-codex",
				Title: "Code review: Codex",
				Type:  "task",
				Metadata: map[string]string{
					"pc.run_target": "plasmacity/codex",
				},
				Retry: &formula.RetrySpec{MaxAttempts: 3},
			},
			{
				ID:    "synthesize",
				Title: "Synthesize findings",
				Type:  "task",
				Needs: []string{"review-claude", "review-codex"},
			},
		},
	}
	specJSON, err := json.Marshal(spec)
	if err != nil {
		t.Fatalf("marshal step spec: %v", err)
	}

	root := mustCreate(t, store, beads.Bead{
		Title:    "workflow",
		Metadata: map[string]string{"pc.kind": "workflow"},
	})
	control := mustCreate(t, store, beads.Bead{
		Title: "review-loop",
		Metadata: map[string]string{
			"pc.kind":                "ralph",
			"pc.root_bead_id":        root.ID,
			"pc.step_ref":            "mol-adopt-pr-v2.review-loop",
			"pc.step_id":             "review-loop",
			"pc.source_step_spec":    string(specJSON),
			"pc.control_epoch":       "1",
			"pc.execution_routed_to": "plasmacity/claude",
		},
	})

	if err := spawnNextAttempt(t.Context(), store, control, 2, ProcessOptions{CityPath: cityPath}); err != nil {
		t.Fatalf("spawnNextAttempt: %v", err)
	}

	scope := findAttemptByRef(t, store, root.ID, "mol-adopt-pr-v2.review-loop.iteration.2")
	if scope.ID == "" {
		t.Fatal("ralph scope iteration not created")
	}
	if scope.Metadata["pc.routed_to"] != "plasmacity/claude" {
		t.Fatalf("scope pc.routed_to = %q, want plasmacity/claude", scope.Metadata["pc.routed_to"])
	}
	if containsString(scope.Labels, "pool:plasmacity/claude") {
		t.Fatalf("scope labels = %v, should not contain legacy pool label", scope.Labels)
	}

	claude := findAttemptByRef(t, store, root.ID, "mol-adopt-pr-v2.review-loop.iteration.2.review-claude")
	if claude.ID == "" {
		t.Fatal("review-claude child not created")
	}
	if got := claude.Metadata["pc.routed_to"]; got != "plasmacity/control-dispatcher" {
		t.Fatalf("review-claude pc.routed_to = %q, want plasmacity/control-dispatcher", got)
	}
	if claude.Metadata["pc.execution_routed_to"] != "plasmacity/claude" {
		t.Fatalf("review-claude pc.execution_routed_to = %q, want plasmacity/claude", claude.Metadata["pc.execution_routed_to"])
	}
	if containsString(claude.Labels, "pool:plasmacity/claude") {
		t.Fatalf("review-claude labels = %v, should not contain legacy pool label", claude.Labels)
	}
	if claude.Assignee != "" {
		t.Fatalf("review-claude assignee = %q, want empty routed control-dispatcher queue", claude.Assignee)
	}

	codex := findAttemptByRef(t, store, root.ID, "mol-adopt-pr-v2.review-loop.iteration.2.review-codex")
	if codex.ID == "" {
		t.Fatal("review-codex child not created")
	}
	if got := codex.Metadata["pc.routed_to"]; got != "plasmacity/control-dispatcher" {
		t.Fatalf("review-codex pc.routed_to = %q, want plasmacity/control-dispatcher", got)
	}
	if codex.Metadata["pc.execution_routed_to"] != "plasmacity/codex" {
		t.Fatalf("review-codex pc.execution_routed_to = %q, want plasmacity/codex", codex.Metadata["pc.execution_routed_to"])
	}
	if containsString(codex.Labels, "pool:plasmacity/codex") {
		t.Fatalf("review-codex labels = %v, should not contain legacy pool label", codex.Labels)
	}
	if containsString(codex.Labels, "pool:plasmacity/claude") {
		t.Fatalf("review-codex labels = %v, should not contain pool:plasmacity/claude", codex.Labels)
	}
	if codex.Assignee != "" {
		t.Fatalf("review-codex assignee = %q, want empty routed control-dispatcher queue", codex.Assignee)
	}

	synthesize := findAttemptByRef(t, store, root.ID, "mol-adopt-pr-v2.review-loop.iteration.2.synthesize")
	if synthesize.ID == "" {
		t.Fatal("synthesize child not created")
	}
	if synthesize.Metadata["pc.routed_to"] != "plasmacity/claude" {
		t.Fatalf("synthesize pc.routed_to = %q, want plasmacity/claude fallback", synthesize.Metadata["pc.routed_to"])
	}
	if containsString(synthesize.Labels, "pool:plasmacity/claude") {
		t.Fatalf("synthesize labels = %v, should not contain legacy pool label", synthesize.Labels)
	}

	assertSpawnedSpecClosedAndUnrouted(t, store, root.ID, "review-claude")
	assertSpawnedSpecClosedAndUnrouted(t, store, root.ID, "review-codex")

	claudeSpec, err := findSpecBead(store, claude)
	if err != nil {
		t.Fatalf("findSpecBead(review-claude): %v", err)
	}
	if claudeSpec.Status != "closed" {
		t.Fatalf("review-claude spec status = %q, want closed", claudeSpec.Status)
	}

	codexSpec, err := findSpecBead(store, codex)
	if err != nil {
		t.Fatalf("findSpecBead(review-codex): %v", err)
	}
	if codexSpec.Status != "closed" {
		t.Fatalf("review-codex spec status = %q, want closed", codexSpec.Status)
	}
}

func assertSpawnedSpecClosedAndUnrouted(t *testing.T, store beads.Store, rootID, specFor string) {
	t.Helper()
	all, err := store.List(beads.ListQuery{
		Metadata:      map[string]string{"pc.root_bead_id": rootID},
		IncludeClosed: true,
		TierMode:      beads.TierBoth,
	})
	if err != nil {
		t.Fatalf("ListByMetadata(pc.root_bead_id=%q): %v", rootID, err)
	}
	for _, bead := range all {
		if bead.Metadata["pc.kind"] != "spec" || bead.Metadata["pc.spec_for"] != specFor {
			continue
		}
		if bead.Status != "closed" {
			t.Fatalf("spec %s status = %q, want closed", bead.ID, bead.Status)
		}
		if bead.Assignee != "" {
			t.Fatalf("spec %s assignee = %q, want empty", bead.ID, bead.Assignee)
		}
		for _, key := range []string{"pc.routed_to", "pc.execution_routed_to"} {
			if bead.Metadata[key] != "" {
				t.Fatalf("spec %s metadata %s = %q, want empty; full metadata: %#v", bead.ID, key, bead.Metadata[key], bead.Metadata)
			}
		}
		return
	}
	t.Fatalf("missing spec bead for %q under root %s", specFor, rootID)
}

// TestSpawnNextAttemptRouteConfigLoadFailureIsTransient is the post-merge
// remediation of PR #4175 on the attempt-spawn path: a route-config load/parse
// failure must be classified as a transient controller-boundary error (retried
// as pending by markControllerSpawnError), not a hard failure that quarantines
// the in-flight molecule. It complements the fanout-path coverage in
// attempt_control_routing_test.go.
func TestSpawnNextAttemptRouteConfigLoadFailureIsTransient(t *testing.T) {
	t.Parallel()

	cityPath := t.TempDir()
	if err := os.WriteFile(filepath.Join(cityPath, "city.toml"), []byte("this = = not valid toml ["), 0o644); err != nil {
		t.Fatalf("write malformed city.toml: %v", err)
	}

	store := beads.NewMemStore()
	spec := &formula.Step{
		ID:    "review-loop",
		Title: "Review / fix loop",
		Type:  "task",
		Ralph: &formula.RalphSpec{MaxAttempts: 3},
		Children: []*formula.Step{{
			ID:       "review-claude",
			Title:    "Code review: Claude",
			Type:     "task",
			Metadata: map[string]string{"pc.run_target": "plasmacity/claude"},
		}},
	}
	specJSON, err := json.Marshal(spec)
	if err != nil {
		t.Fatalf("marshal step spec: %v", err)
	}
	root := mustCreate(t, store, beads.Bead{
		Title:    "workflow",
		Metadata: map[string]string{"pc.kind": "workflow"},
	})
	control := mustCreate(t, store, beads.Bead{
		Title: "review-loop",
		Metadata: map[string]string{
			"pc.kind":                "ralph",
			"pc.root_bead_id":        root.ID,
			"pc.step_ref":            "mol-adopt-pr-v2.review-loop",
			"pc.step_id":             "review-loop",
			"pc.source_step_spec":    string(specJSON),
			"pc.control_epoch":       "1",
			"pc.execution_routed_to": "plasmacity/claude",
		},
	})

	err = spawnNextAttempt(t.Context(), store, control, 2, ProcessOptions{CityPath: cityPath})
	if err == nil {
		t.Fatal("spawnNextAttempt: want error on malformed route config, got nil")
	}
	if !IsTransientControllerError(err) {
		t.Fatalf("route-config load failure classified hard (%v); want transient so the molecule retries as pending", err)
	}
}

func TestSpawnNextAttemptRoutesDirectSessionRetryControlViaDispatcher(t *testing.T) {
	t.Parallel()

	store := beads.NewMemStore()
	_ = mustCreate(t, store, beads.Bead{
		Title:  "sky",
		Type:   session.BeadType,
		Labels: []string{session.LabelSession},
		Metadata: map[string]string{
			"alias":        "sky",
			"session_name": "s-gc-sky",
		},
	})
	spec := &formula.Step{
		ID:    "review-loop",
		Title: "Review / fix loop",
		Type:  "task",
		Ralph: &formula.RalphSpec{MaxAttempts: 3},
		Children: []*formula.Step{{
			ID:       "review-direct",
			Title:    "Code review",
			Type:     "task",
			Assignee: "sky",
			Retry:    &formula.RetrySpec{MaxAttempts: 3},
		}},
	}
	specJSON, err := json.Marshal(spec)
	if err != nil {
		t.Fatalf("marshal step spec: %v", err)
	}

	root := mustCreate(t, store, beads.Bead{
		Title:    "workflow",
		Metadata: map[string]string{"pc.kind": "workflow"},
	})
	control := mustCreate(t, store, beads.Bead{
		Title: "review-loop",
		Metadata: map[string]string{
			"pc.kind":             "ralph",
			"pc.root_bead_id":     root.ID,
			"pc.step_ref":         "mol-direct.review-loop",
			"pc.step_id":          "review-loop",
			"pc.source_step_spec": string(specJSON),
			"pc.control_epoch":    "1",
		},
	})

	if err := spawnNextAttempt(t.Context(), store, control, 2, testProcessOptionsWithControlDispatcher("")); err != nil {
		t.Fatalf("spawnNextAttempt: %v", err)
	}

	child := findAttemptByRef(t, store, root.ID, "mol-direct.review-loop.iteration.2.review-direct")
	if child.ID == "" {
		t.Fatal("review-direct child not created")
	}
	if got := child.Assignee; got != "" {
		t.Fatalf("review-direct assignee = %q, want empty when control-dispatcher is unresolved", got)
	}
	if got := child.Metadata["pc.routed_to"]; got != config.ControlDispatcherAgentName {
		t.Fatalf("review-direct pc.routed_to = %q, want %q", got, config.ControlDispatcherAgentName)
	}
	if got := child.Metadata["pc.execution_routed_to"]; got != "sky" {
		t.Fatalf("review-direct pc.execution_routed_to = %q, want direct session target preserved", got)
	}
}

func TestSpawnNextAttemptAttachesDrainControl(t *testing.T) {
	t.Parallel()

	store := beads.NewMemStore()
	spec := &formula.Step{
		ID:    "loop",
		Title: "Loop",
		Type:  "task",
		Ralph: &formula.RalphSpec{MaxAttempts: 3},
		Children: []*formula.Step{
			{
				ID:    "drain-items",
				Title: "Drain items",
				Drain: &formula.DrainSpec{Context: "separate", Formula: "item-formula"},
			},
		},
	}
	specJSON, err := json.Marshal(spec)
	if err != nil {
		t.Fatalf("marshal step spec: %v", err)
	}
	root := mustCreate(t, store, beads.Bead{
		Title:    "workflow",
		Metadata: map[string]string{"pc.kind": "workflow"},
	})
	control := mustCreate(t, store, beads.Bead{
		Title: "loop",
		Metadata: map[string]string{
			"pc.kind":             "ralph",
			"pc.root_bead_id":     root.ID,
			"pc.step_ref":         "mol-int.loop",
			"pc.step_id":          "loop",
			"pc.source_step_spec": string(specJSON),
			"pc.control_epoch":    "1",
		},
	})

	if err := spawnNextAttempt(t.Context(), store, control, 2, testProcessOptionsWithControlDispatcher("")); err != nil {
		t.Fatalf("spawnNextAttempt: %v", err)
	}

	drain := findAttemptByRef(t, store, root.ID, "mol-int.loop.iteration.2.drain-items")
	if drain.ID == "" {
		t.Fatal("drain control bead not attached for iteration 2")
	}
	if got := drain.Metadata["pc.kind"]; got != "drain" {
		t.Errorf("drain pc.kind = %q, want drain", got)
	}
	if got := drain.Metadata["pc.drain_formula"]; got != "item-formula" {
		t.Errorf("drain pc.drain_formula = %q, want item-formula", got)
	}
	// Drain is a control-dispatcher kind on the compile path; attempt
	// re-spawn must route it the same way.
	if got := drain.Metadata["pc.routed_to"]; got != config.ControlDispatcherAgentName {
		t.Errorf("drain pc.routed_to = %q, want %q", got, config.ControlDispatcherAgentName)
	}
}

func TestResolveAttemptRouteBinding_ConfigTargetBeatsCollidingSessionAlias(t *testing.T) {
	t.Parallel()

	store := beads.NewMemStore()
	if _, err := store.Create(beads.Bead{
		Title:  "colliding session",
		Type:   session.BeadType,
		Labels: []string{session.LabelSession},
		Metadata: map[string]string{
			"alias":        "plasmacity/claude",
			"session_name": "s-gc-colliding",
		},
	}); err != nil {
		t.Fatalf("create colliding session: %v", err)
	}
	cfg := &config.City{
		Workspace: config.Workspace{Name: "test-city"},
		Agents: []config.Agent{{
			Name: "claude",
			Dir:  "plasmacity",
		}},
	}

	binding, ok := resolveAttemptRouteBinding("plasmacity/claude", cfg, store)
	if !ok {
		t.Fatal("resolveAttemptRouteBinding did not resolve config target")
	}
	if binding.directSessionID != "" {
		t.Fatalf("directSessionID = %q, want empty so config route is not hijacked by alias", binding.directSessionID)
	}
	if binding.qualifiedName != "plasmacity/claude" || !binding.metadataOnly {
		t.Fatalf("binding = %+v, want metadata-only plasmacity/claude config route", binding)
	}
}

func TestResolveAttemptRouteBinding_NamedSessionTargetUsesCanonicalBeadID(t *testing.T) {
	t.Parallel()

	store := &countingAttemptRouteStore{MemStore: beads.NewMemStore()}
	named, err := store.Create(beads.Bead{
		Title:  "worker",
		Type:   session.BeadType,
		Labels: []string{session.LabelSession},
		Metadata: map[string]string{
			"session_name":              "test-city--worker",
			"template":                  "worker",
			"configured_named_session":  "true",
			"configured_named_identity": "worker",
			"configured_named_mode":     "on_demand",
			"state":                     "asleep",
			"continuity_eligible":       "true",
		},
	})
	if err != nil {
		t.Fatalf("create named session: %v", err)
	}
	maxActive := 1
	cfg := &config.City{
		Workspace: config.Workspace{Name: "test-city"},
		Agents: []config.Agent{{
			Name:              "worker",
			MaxActiveSessions: &maxActive,
		}},
		NamedSessions: []config.NamedSession{{
			Template: "worker",
			Mode:     "on_demand",
		}},
	}

	startCalls := store.calls
	binding, ok := resolveAttemptRouteBinding("worker", cfg, store)
	if !ok {
		t.Fatal("resolveAttemptRouteBinding did not resolve named target")
	}
	if binding.directSessionID != named.ID {
		t.Fatalf("directSessionID = %q, want canonical named bead ID %q", binding.directSessionID, named.ID)
	}
	if binding.qualifiedName != "" {
		t.Fatalf("binding = %+v, want direct named session only", binding)
	}
	// Per-resolution List calls must stay bounded so the per-attempt cost
	// does not fan out under reconciler load. The previous implementation
	// issued four sequential List calls per resolution; collapsing them
	// into one label-scoped scan was the fix for ga-pa57. Allow a small
	// margin (≤2) for unrelated lookups in the binding path while still
	// guarding against regression to the four-call shape.
	if delta := store.calls - startCalls; delta > 2 {
		t.Fatalf("resolveAttemptRouteBinding issued %d List calls, want ≤2 (regression risk for ga-pa57 contention)", delta)
	}
}

type countingAttemptRouteStore struct {
	*beads.MemStore
	calls int
}

func (s *countingAttemptRouteStore) List(query beads.ListQuery) ([]beads.Bead, error) {
	s.calls++
	return s.MemStore.List(query)
}

func TestResolveAttemptRouteBinding_NamedSessionTargetWithoutCanonicalBeadUsesMetadataRoute(t *testing.T) {
	t.Parallel()

	store := beads.NewMemStore()
	maxActive := 1
	cfg := &config.City{
		Workspace: config.Workspace{Name: "test-city"},
		Agents: []config.Agent{{
			Name:              "worker",
			MaxActiveSessions: &maxActive,
		}},
		NamedSessions: []config.NamedSession{{
			Template: "worker",
			Mode:     "on_demand",
		}},
	}

	binding, ok := resolveAttemptRouteBinding("worker", cfg, store)
	if !ok {
		t.Fatal("resolveAttemptRouteBinding did not resolve named target")
	}
	if binding.directSessionID != "" {
		t.Fatalf("directSessionID = %q, want empty without canonical bead", binding.directSessionID)
	}
	if binding.qualifiedName != "worker" || !binding.metadataOnly {
		t.Fatalf("binding = %+v, want metadata-only worker route", binding)
	}
}

// Regression for the "munged pre-assignment" bug: a single-session config
// agent's attempt/fanout steps must be delivered by pc.routed_to (the alias)
// with an EMPTY Assignee, not pre-stamped with the munged runtime session name
// (e.g. "gascity-packs/pc.run-operator" -> "gascity-packs--pc__run-operator").
// A pre-stamped agent-shaped Assignee matched no claim/wake/reaper identity and
// hid the bead from --unassigned routed demand, leaving it unclaimable.
func TestApplyAttemptStepRoute_SingleSessionConfigAgentRoutesUnassigned(t *testing.T) {
	t.Parallel()

	store := beads.NewMemStore()
	maxActive := 1
	cfg := &config.City{
		Workspace: config.Workspace{Name: "gascity-packs"},
		Agents: []config.Agent{{
			Name:              "pc.run-operator",
			MaxActiveSessions: &maxActive,
		}},
	}

	binding, ok := resolveAttemptRouteBinding("pc.run-operator", cfg, store)
	if !ok {
		t.Fatal("resolveAttemptRouteBinding did not resolve config-agent target")
	}
	if binding.directSessionID != "" || binding.qualifiedName == "" {
		t.Fatalf("binding = %+v, want a routed config-agent binding", binding)
	}

	step := &formula.RecipeStep{ID: "s1", Metadata: map[string]string{}}
	applyAttemptStepRoute(step, "pc.run-operator", cfg, store)
	if step.Assignee != "" {
		t.Fatalf("Assignee = %q, want empty (delivered via pc.routed_to; session binds on claim)", step.Assignee)
	}
	if step.Metadata[beadmeta.RoutedToMetadataKey] != binding.qualifiedName {
		t.Fatalf("pc.routed_to = %q, want the config alias %q", step.Metadata[beadmeta.RoutedToMetadataKey], binding.qualifiedName)
	}
}

func TestApplyAttemptControlStepRoute_ConfiguredControlDispatcherUsesMetadataRoute(t *testing.T) {
	t.Parallel()

	maxActive := 1
	cfg := &config.City{
		Workspace: config.Workspace{Name: "maintainer-city"},
		Daemon:    config.DaemonConfig{FormulaV2: boolPtr(true)},
		Rigs: []config.Rig{{
			Name: "plasmacity",
			Path: t.TempDir(),
		}},
		Agents: []config.Agent{{
			Name: "claude",
			Dir:  "plasmacity",
		}, {
			Name:              config.ControlDispatcherAgentName,
			Dir:               "plasmacity",
			StartCommand:      config.ControlDispatcherStartCommandFor("{{.Agent}}"),
			ProcessNames:      []string{"pc"},
			MaxActiveSessions: &maxActive,
		}},
	}

	step := &formula.RecipeStep{
		Metadata: map[string]string{
			"pc.routed_to": "stale-route",
		},
	}
	if err := applyAttemptControlStepRoute(step, "plasmacity/claude", cfg, beads.NewMemStore()); err != nil {
		t.Fatalf("applyAttemptControlStepRoute: %v", err)
	}

	if step.Assignee != "" {
		t.Fatalf("assignee = %q, want empty routed control-dispatcher queue", step.Assignee)
	}
	if got := step.Metadata["pc.routed_to"]; got != "plasmacity/control-dispatcher" {
		t.Fatalf("pc.routed_to = %q, want plasmacity/control-dispatcher", got)
	}
	if got := step.Metadata["pc.execution_routed_to"]; got != "plasmacity/claude" {
		t.Fatalf("pc.execution_routed_to = %q, want plasmacity/claude", got)
	}
}

func TestApplyAttemptControlStepRoute_UsesExecutionRigContextForDirectSessionTarget(t *testing.T) {
	t.Parallel()

	maxActive := 1
	cfg := &config.City{
		Workspace: config.Workspace{Name: "maintainer-city"},
		Rigs: []config.Rig{{
			Name: "frontend",
			Path: t.TempDir(),
		}},
		Agents: []config.Agent{{
			Name:              config.ControlDispatcherAgentName,
			Dir:               "frontend",
			StartCommand:      config.ControlDispatcherStartCommandFor("{{.Agent}}"),
			ProcessNames:      []string{"pc"},
			MaxActiveSessions: &maxActive,
		}},
	}
	store := beads.NewMemStore()
	sessionBead, err := store.Create(beads.Bead{
		Title:  "frontend reviewer",
		Type:   session.BeadType,
		Labels: []string{session.LabelSession},
		Metadata: map[string]string{
			"session_name": "reviewer-1",
			"template":     "frontend/reviewer",
			"state":        "active",
		},
	})
	if err != nil {
		t.Fatalf("create session bead: %v", err)
	}
	step := &formula.RecipeStep{
		Metadata: map[string]string{
			"pc.execution_rig_context": "frontend",
			"pc.routed_to":             "stale-route",
		},
	}

	if err := applyAttemptControlStepRoute(step, sessionBead.ID, cfg, store); err != nil {
		t.Fatalf("applyAttemptControlStepRoute: %v", err)
	}

	if step.Assignee != "" {
		t.Fatalf("assignee = %q, want empty routed control-dispatcher queue", step.Assignee)
	}
	if got := step.Metadata["pc.routed_to"]; got != "frontend/control-dispatcher" {
		t.Fatalf("pc.routed_to = %q, want frontend/control-dispatcher", got)
	}
	if got := step.Metadata["pc.execution_routed_to"]; got != sessionBead.ID {
		t.Fatalf("pc.execution_routed_to = %q, want direct session id %q", got, sessionBead.ID)
	}
}

// TestApplyAttemptControlStepRoute_UsesRigDispatcherForRigExecution covers the
// attempt-time analog of graph.v2 decoration: with a bound city dispatcher
// (core.control-dispatcher, Dir="", max_active_sessions=1) plus a
// per-rig copy (fixture/core.control-dispatcher), an attempt-kind control bead
// whose execution target lives in the rig must keep the rig-qualified route.
func TestApplyAttemptControlStepRoute_UsesRigDispatcherForRigExecution(t *testing.T) {
	t.Parallel()

	maxActive := 1
	cfg := &config.City{
		Workspace: config.Workspace{Name: "maintainer-city"},
		Daemon:    config.DaemonConfig{FormulaV2: boolPtr(true)},
		Rigs: []config.Rig{{
			Name: "fixture",
			Path: t.TempDir(),
		}},
		Agents: []config.Agent{{
			Name:              config.ControlDispatcherAgentName,
			BindingName:       "core",
			StartCommand:      config.ControlDispatcherStartCommandFor("{{.Agent}}"),
			ProcessNames:      []string{"pc"},
			MaxActiveSessions: &maxActive,
		}, {
			Name:              config.ControlDispatcherAgentName,
			BindingName:       "core",
			Dir:               "fixture",
			StartCommand:      config.ControlDispatcherStartCommandFor("{{.Agent}}"),
			ProcessNames:      []string{"pc"},
			MaxActiveSessions: &maxActive,
		}, {
			Name: "superpowers.brainstorming",
			Dir:  "fixture",
		}},
	}

	step := &formula.RecipeStep{
		Metadata: map[string]string{
			"pc.routed_to": "stale-route",
		},
	}
	if err := applyAttemptControlStepRoute(step, "fixture/superpowers.brainstorming", cfg, beads.NewMemStore()); err != nil {
		t.Fatalf("applyAttemptControlStepRoute: %v", err)
	}

	if step.Assignee != "" {
		t.Fatalf("assignee = %q, want empty routed control-dispatcher queue", step.Assignee)
	}
	if got := step.Metadata["pc.routed_to"]; got != "fixture/core.control-dispatcher" {
		t.Fatalf("pc.routed_to = %q, want fixture/core.control-dispatcher", got)
	}
	if got := step.Metadata["pc.execution_routed_to"]; got != "fixture/superpowers.brainstorming" {
		t.Fatalf("pc.execution_routed_to = %q, want fixture/superpowers.brainstorming", got)
	}
}

func TestApplyAttemptControlStepRoute_UsesOwningStoreScopeOverExecutionScope(t *testing.T) {
	t.Parallel()

	maxActive := 1
	cfg := &config.City{Agents: []config.Agent{
		{Name: "city-worker", Scope: "city"},
		{
			Name:              config.ControlDispatcherAgentName,
			BindingName:       "core",
			StartCommand:      config.ControlDispatcherStartCommandFor("{{.Agent}}"),
			MaxActiveSessions: &maxActive,
		},
		{
			Name:              config.ControlDispatcherAgentName,
			BindingName:       "core",
			Dir:               "fixture",
			StartCommand:      config.ControlDispatcherStartCommandFor("{{.Agent}}"),
			MaxActiveSessions: &maxActive,
		},
	}}
	step := &formula.RecipeStep{Metadata: map[string]string{
		"pc.root_store_ref": "rig:fixture",
		"pc.routed_to":      "stale-route",
	}}

	if err := applyAttemptControlStepRoute(step, "city-worker", cfg, beads.NewMemStore()); err != nil {
		t.Fatalf("applyAttemptControlStepRoute: %v", err)
	}
	if got := step.Metadata["pc.routed_to"]; got != "fixture/core.control-dispatcher" {
		t.Fatalf("pc.routed_to = %q, want owning-store route fixture/core.control-dispatcher", got)
	}
	if got := step.Metadata["pc.execution_routed_to"]; got != "city-worker" {
		t.Fatalf("pc.execution_routed_to = %q, want city-worker", got)
	}
}

func TestApplyAttemptControlStepRoute_UsesCityStoreScopeOverRigExecution(t *testing.T) {
	t.Parallel()

	maxActive := 1
	cfg := &config.City{Agents: []config.Agent{
		{Name: "worker", Dir: "fixture"},
		{
			Name:              config.ControlDispatcherAgentName,
			BindingName:       "core",
			StartCommand:      config.ControlDispatcherStartCommandFor("{{.Agent}}"),
			MaxActiveSessions: &maxActive,
		},
		{
			Name:              config.ControlDispatcherAgentName,
			BindingName:       "core",
			Dir:               "fixture",
			StartCommand:      config.ControlDispatcherStartCommandFor("{{.Agent}}"),
			MaxActiveSessions: &maxActive,
		},
	}}
	step := &formula.RecipeStep{Metadata: map[string]string{
		beadmeta.RootStoreRefMetadataKey: "city:maintainer-city",
	}}

	if err := applyAttemptControlStepRoute(step, "fixture/worker", cfg, beads.NewMemStore()); err != nil {
		t.Fatalf("applyAttemptControlStepRoute: %v", err)
	}
	if got := step.Metadata[beadmeta.RoutedToMetadataKey]; got != "core.control-dispatcher" {
		t.Fatalf("pc.routed_to = %q, want owning city-store route core.control-dispatcher", got)
	}
	if got := step.Metadata[beadmeta.ExecutionRoutedToMetadataKey]; got != "fixture/worker" {
		t.Fatalf("pc.execution_routed_to = %q, want fixture/worker", got)
	}
}

func TestApplyAttemptControlStepRoute_RejectsMissingOwningStoreDispatcher(t *testing.T) {
	t.Parallel()

	maxActive := 1
	cfg := &config.City{Agents: []config.Agent{{
		Name:              config.ControlDispatcherAgentName,
		BindingName:       "core",
		StartCommand:      config.ControlDispatcherStartCommandFor("{{.Agent}}"),
		MaxActiveSessions: &maxActive,
	}}}
	step := &formula.RecipeStep{Metadata: map[string]string{
		"pc.root_store_ref": "rig:fixture",
	}}

	err := applyAttemptControlStepRoute(step, "city-worker", cfg, beads.NewMemStore())
	if err == nil || !strings.Contains(err.Error(), `control-dispatcher agent for rig "fixture" not found`) {
		t.Fatalf("applyAttemptControlStepRoute error = %v, want missing fixture dispatcher", err)
	}
	if got := step.Metadata["pc.routed_to"]; got != "" {
		t.Fatalf("pc.routed_to = %q, want no invented route", got)
	}
}

func TestSpawnNextAttemptUsesOwningCityStoreForRigExecution(t *testing.T) {
	t.Parallel()

	cityPath := t.TempDir()
	if err := os.WriteFile(filepath.Join(cityPath, "city.toml"), []byte(`
[workspace]
name = "maintainer-city"

[daemon]
formula_v2 = true

[[rigs]]
name = "frontend"
path = "/tmp/frontend"

[[rigs]]
name = "backend"
path = "/tmp/backend"

[[agent]]
name = "reviewer"
dir = "frontend"

[[agent]]
name = "control-dispatcher"
max_active_sessions = 1

[[agent]]
name = "control-dispatcher"
dir = "frontend"
max_active_sessions = 1

[[agent]]
name = "reviewer"
dir = "backend"

[[agent]]
name = "control-dispatcher"
dir = "backend"
max_active_sessions = 1
`), 0o644); err != nil {
		t.Fatalf("write city.toml: %v", err)
	}

	store := beads.NewMemStore()
	spec := &formula.Step{
		ID:    "review-loop",
		Title: "Review loop",
		Type:  "task",
		Ralph: &formula.RalphSpec{MaxAttempts: 3},
		Children: []*formula.Step{
			{
				ID:    "review",
				Title: "Review",
				Type:  "task",
				Metadata: map[string]string{
					"pc.run_target":     "reviewer",
					"pc.root_store_ref": "rig:frontend",
				},
				Retry: &formula.RetrySpec{MaxAttempts: 2},
			},
		},
	}
	specJSON, err := json.Marshal(spec)
	if err != nil {
		t.Fatalf("marshal step spec: %v", err)
	}

	root := mustCreate(t, store, beads.Bead{
		Title:    "workflow",
		Metadata: map[string]string{"pc.kind": "workflow"},
	})
	control := mustCreate(t, store, beads.Bead{
		Title: "review-loop",
		Metadata: map[string]string{
			"pc.kind":                "ralph",
			"pc.root_bead_id":        root.ID,
			"pc.step_ref":            "mol-adopt-pr-v2.review-loop",
			"pc.step_id":             "review-loop",
			"pc.source_step_spec":    string(specJSON),
			"pc.control_epoch":       "1",
			"pc.execution_routed_to": "frontend/reviewer",
			"pc.root_store_ref":      "city:maintainer-city",
		},
	})

	if err := spawnNextAttempt(t.Context(), store, control, 2, ProcessOptions{CityPath: cityPath}); err != nil {
		t.Fatalf("spawnNextAttempt: %v", err)
	}

	review := findAttemptByRef(t, store, root.ID, "mol-adopt-pr-v2.review-loop.iteration.2.review")
	if review.ID == "" {
		t.Fatal("review child not created")
	}
	if got := review.Metadata["pc.execution_routed_to"]; got != "frontend/reviewer" {
		t.Fatalf("review pc.execution_routed_to = %q, want frontend/reviewer", got)
	}
	if got := review.Metadata["pc.routed_to"]; got != "control-dispatcher" {
		t.Fatalf("review pc.routed_to = %q, want owning city-store route control-dispatcher", got)
	}
	if got := review.Metadata["pc.root_store_ref"]; got != "city:maintainer-city" {
		t.Fatalf("review pc.root_store_ref = %q, want authoritative parent store city:maintainer-city", got)
	}
	if review.Assignee != "" {
		t.Fatalf("review assignee = %q, want empty routed control-dispatcher queue", review.Assignee)
	}
}

func TestApplyAttemptControlStepRoute_MinimalRigScopedDispatcherUsesMetadataRoute(t *testing.T) {
	t.Parallel()

	cfg := &config.City{
		Workspace: config.Workspace{Name: "maintainer-city"},
		Agents: []config.Agent{
			{
				Name: "claude",
				Dir:  "plasmacity",
			},
			{
				Name: "control-dispatcher",
				Dir:  "plasmacity",
			},
		},
	}

	step := &formula.RecipeStep{
		Metadata: map[string]string{
			"pc.routed_to": "stale-route",
		},
	}
	if err := applyAttemptControlStepRoute(step, "plasmacity/claude", cfg, beads.NewMemStore()); err != nil {
		t.Fatalf("applyAttemptControlStepRoute: %v", err)
	}

	if step.Assignee != "" {
		t.Fatalf("assignee = %q, want empty routed control-dispatcher queue", step.Assignee)
	}
	if got := step.Metadata["pc.routed_to"]; got != "plasmacity/control-dispatcher" {
		t.Fatalf("pc.routed_to = %q, want plasmacity/control-dispatcher", got)
	}
}

func TestApplyAttemptControlStepRoute_KeepsControlBeadsOnDispatcherForNamedExecutionTarget(t *testing.T) {
	t.Parallel()

	store := beads.NewMemStore()
	if _, err := store.Create(beads.Bead{
		Title:  "worker",
		Type:   session.BeadType,
		Labels: []string{session.LabelSession},
		Metadata: map[string]string{
			"session_name":              "worker",
			"template":                  "worker",
			"configured_named_session":  "true",
			"configured_named_identity": "worker",
			"configured_named_mode":     "always",
			"state":                     "active",
		},
	}); err != nil {
		t.Fatalf("create named session: %v", err)
	}
	_, err := store.Create(beads.Bead{
		Title:  "control-dispatcher",
		Type:   session.BeadType,
		Labels: []string{session.LabelSession},
		Metadata: map[string]string{
			"session_name":              "control-dispatcher",
			"template":                  config.ControlDispatcherAgentName,
			"configured_named_session":  "true",
			"configured_named_identity": config.ControlDispatcherAgentName,
			"configured_named_mode":     "always",
			"state":                     "active",
		},
	})
	if err != nil {
		t.Fatalf("create control-dispatcher session: %v", err)
	}

	maxActive := 1
	cfg := &config.City{
		Workspace: config.Workspace{Name: "test-city"},
		Agents: []config.Agent{{
			Name:              "worker",
			MaxActiveSessions: &maxActive,
		}, {
			Name:              config.ControlDispatcherAgentName,
			StartCommand:      config.ControlDispatcherStartCommandFor("{{.Agent}}"),
			ProcessNames:      []string{"pc"},
			MaxActiveSessions: &maxActive,
		}},
		NamedSessions: []config.NamedSession{{
			Template: "worker",
			Mode:     "always",
		}},
	}

	step := &formula.RecipeStep{
		ID:       "review-scope-check",
		Title:    "Finalize scope for review",
		Type:     "task",
		Metadata: map[string]string{"pc.kind": "scope-check"},
	}

	if err := applyAttemptControlStepRoute(step, "worker", cfg, store); err != nil {
		t.Fatalf("applyAttemptControlStepRoute: %v", err)
	}

	if got := step.Metadata["pc.execution_routed_to"]; got != "worker" {
		t.Fatalf("pc.execution_routed_to = %q, want worker", got)
	}
	if got := step.Metadata["pc.routed_to"]; got != "control-dispatcher" {
		t.Fatalf("pc.routed_to = %q, want control-dispatcher", got)
	}
	if step.Assignee != "" {
		t.Fatalf("assignee = %q, want empty routed control-dispatcher queue", step.Assignee)
	}
}

func containsString(values []string, want string) bool {
	for _, value := range values {
		if value == want {
			return true
		}
	}
	return false
}

// TestBuildAttemptRecipeScopeMetadataForRalph verifies that ralph iteration
// root beads get scope metadata (pc.scope_role, pc.scope_name, pc.ralph_step_id).
func TestBuildAttemptRecipeScopeMetadataForRalph(t *testing.T) {
	t.Parallel()

	step := &formula.Step{
		ID:    "self-review",
		Title: "Self Review",
		Type:  "task",
		Ralph: &formula.RalphSpec{MaxAttempts: 5},
		Children: []*formula.Step{
			{ID: "implement", Title: "Implement", Type: "task"},
			{ID: "check", Title: "Check", Type: "task", Needs: []string{"implement"}},
		},
	}

	control := beads.Bead{
		ID: "pc-1",
		Metadata: map[string]string{
			"pc.step_id":  "self-review",
			"pc.step_ref": "mol-demo.self-review",
		},
	}

	recipe := buildAttemptRecipe(step, control, 3)

	rootStep := recipe.Steps[0]
	if rootStep.Metadata["pc.kind"] != "scope" {
		t.Errorf("root pc.kind = %q, want scope", rootStep.Metadata["pc.kind"])
	}
	if rootStep.Metadata["pc.scope_role"] != "body" {
		t.Errorf("root pc.scope_role = %q, want body", rootStep.Metadata["pc.scope_role"])
	}
	if rootStep.Metadata["pc.scope_name"] != "self-review" {
		t.Errorf("root pc.scope_name = %q, want self-review", rootStep.Metadata["pc.scope_name"])
	}
	if rootStep.Metadata["pc.ralph_step_id"] != "self-review" {
		t.Errorf("root pc.ralph_step_id = %q, want self-review", rootStep.Metadata["pc.ralph_step_id"])
	}
}

// TestRetryIdempotencyKeyPreventsDoubleSpawn verifies that processing the
// same control bead twice (e.g., due to a race in the controller) does not
// create duplicate attempt sub-DAGs.
func TestRetryIdempotencyKeyPreventsDoubleSpawn(t *testing.T) {
	t.Parallel()
	store := beads.NewMemStore()

	spec := &formula.Step{
		ID:    "build",
		Title: "Build",
		Type:  "task",
		Retry: &formula.RetrySpec{MaxAttempts: 3},
	}
	root, control := makeRetryControl(t, store, "mol-test.build", spec, 3)

	attempt1 := makeAttemptBead(t, store, root.ID, "mol-test.build.attempt.1", 1, map[string]string{
		"pc.outcome":        "fail",
		"pc.failure_class":  "transient",
		"pc.failure_reason": "flaky",
	})
	mustDep(t, store, control.ID, attempt1.ID, "blocks")

	// Process once — spawns attempt 2.
	_, err := processRetryControl(store, mustGet(t, store, control.ID), ProcessOptions{})
	if err != nil {
		t.Fatalf("first process: %v", err)
	}

	allAfterFirst, _ := store.ListOpen()
	countAfterFirst := len(allAfterFirst)

	// Process again with same state -- epoch conflict should prevent double spawn.
	// The epoch was already incremented by the first Attach, so a second
	// processRetryControl with the same attempt (attempt 1 still closed, attempt 2
	// still open) will find attempt 2 as the latest and see it's not closed.
	// This verifies the pending guard.
	_, err = processRetryControl(store, mustGet(t, store, control.ID), ProcessOptions{})
	if !errors.Is(err, ErrControlPending) {
		t.Fatalf("second process error = %v, want %v", err, ErrControlPending)
	}

	// No new beads should have been created.
	allAfterSecond, _ := store.ListOpen()
	if len(allAfterSecond) != countAfterFirst {
		t.Errorf("bead count changed: %d → %d (double spawn?)", countAfterFirst, len(allAfterSecond))
	}
}

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

// findAttemptByRef finds a bead with a matching pc.step_ref in the workflow.
func findAttemptByRef(t *testing.T, store beads.Store, _, stepRef string) beads.Bead {
	t.Helper()
	all, err := store.List(beads.ListQuery{AllowScan: true, TierMode: beads.TierBoth})
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	for _, b := range all {
		if b.Metadata["pc.step_ref"] == stepRef {
			return b
		}
	}
	return beads.Bead{}
}
