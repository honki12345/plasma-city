package main

import (
	"bytes"
	"context"
	"testing"
	"time"

	"github.com/honki12345/plasma-city/internal/beads"
	"github.com/honki12345/plasma-city/internal/config"
)

// Pins the cause of "two queued beads, max=2, pool stays at one session": a
// freshly created pool session that has just claimed one bead is protected
// capacity. If its claim is missing from the assigned-work input (the
// controller read a stale cache), the session is treated as idle and absorbs
// the second bead's new-demand slot, so desired stays 1. With the claim
// visible the session is a resume request and the second bead gets its own
// session.
func TestComputePoolDesiredStates_ClaimedWorkMustBeVisibleToScaleOut(t *testing.T) {
	cfg := &config.City{Agents: []config.Agent{poolAgent("claude", "", intPtr(2), 1)}}
	now := time.Now()
	sess := protectedPoolSessionBeadAt("sess-1", now.Add(-10*time.Second))
	sessions := sessionInfosFromBeads([]beads.Bead{sess})
	// One bead is still ready (scale_check=1); the other is in progress,
	// claimed by sess-1.
	scale := map[string]int{"claude": 1}

	stale := PoolDesiredCounts(ComputePoolDesiredStatesAt(cfg, nil, sessions, scale, now))
	if stale["claude"] != 1 {
		t.Fatalf("claim invisible: desired = %d, want 1 (the bug's shape)", stale["claude"])
	}

	claimed := []beads.Bead{workBead("w1", "claude", "sess-1", "in_progress", 2)}
	fresh := PoolDesiredCounts(ComputePoolDesiredStatesAt(cfg, claimed, sessions, scale, now))
	if fresh["claude"] != 2 {
		t.Fatalf("claim visible: desired = %d, want 2", fresh["claude"])
	}
}

// A won claim publishes the claimed bead (bead.updated) so the controller's
// cache sees it on the next tick; a lost race publishes nothing.
func TestClaimHookWorkEmitsClaimedBead(t *testing.T) {
	stores := []hookStore{{dir: "city", env: []string{"PC_STORE=city"}}}
	run := func(_, _ string, _ []string) (string, error) {
		return `[{"id":"hw-1","status":"open","metadata":{"pc.routed_to":"worker"}}]`, nil
	}
	var emitted []beads.Bead
	ops := hookClaimOps{
		Claim: func(_ context.Context, _ string, _ []string, beadID, assignee string) (beads.Bead, bool, error) {
			return beads.Bead{ID: beadID, Status: "in_progress", Assignee: assignee, Metadata: map[string]string{"pc.routed_to": "worker"}}, true, nil
		},
		EmitClaimRejected: func(string, string, string) {},
		EmitClaimed:       func(b beads.Bead) { emitted = append(emitted, b) },
		ResolveWorkBranch: func(hookClaimWorkTree) string { return "" },
	}
	opts := hookClaimOptions{Assignee: "worker-1", IdentityCandidates: []string{"worker-1"}, RouteTargets: []string{"worker"}, JSON: true}
	var stdout, stderr bytes.Buffer
	if code := claimHookWorkWithRunner("bd ready --json", "city", stores[0].env, stores, opts, ops, run, func(string, error) {}, &stdout, &stderr); code != 0 {
		t.Fatalf("claim = %d; stderr=%s", code, stderr.String())
	}
	if len(emitted) != 1 || emitted[0].ID != "hw-1" || emitted[0].Assignee != "worker-1" || emitted[0].Status != "in_progress" {
		t.Fatalf("emitted = %+v, want the claimed hw-1", emitted)
	}

	emitted = nil
	ops.Claim = func(_ context.Context, _ string, _ []string, beadID, _ string) (beads.Bead, bool, error) {
		return beads.Bead{ID: beadID, Status: "in_progress", Assignee: "worker-2", Metadata: map[string]string{"pc.routed_to": "worker"}}, false, nil
	}
	stdout.Reset()
	stderr.Reset()
	_ = claimHookWorkWithRunner("bd ready --json", "city", stores[0].env, stores, opts, ops, run, func(string, error) {}, &stdout, &stderr)
	if len(emitted) != 0 {
		t.Fatalf("lost race emitted %+v, want nothing", emitted)
	}
}
