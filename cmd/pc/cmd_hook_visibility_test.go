package main

import (
	"bytes"
	"encoding/json"
	"testing"

	"github.com/honki12345/plasma-city/internal/beadmeta"
	"github.com/honki12345/plasma-city/internal/beads"
	"github.com/honki12345/plasma-city/internal/config"
)

// --- hookRouteIdentitiesEqual ----------------------------------------------

func TestHookRouteIdentitiesEqual(t *testing.T) {
	cases := []struct {
		name string
		a, b string
		want bool
	}{
		{"identical canonical", "plasmacity/builder", "plasmacity/builder", true},
		{"canonical vs dash-encoded", "plasmacity/builder", "plasmacity--builder", true},
		{"canonical vs dot-encoded", "gastown.mayor", "gastown__mayor", true},
		{"both dash-encoded, same identity", "plasmacity--builder", "plasmacity--builder", true},
		{"different rigs", "rig-a/planner", "rig-b/planner", false},
		{"different agents, same rig", "plasmacity/builder", "plasmacity/reviewer", false},
		{"empty vs non-empty", "", "plasmacity/builder", false},
		// A legacy bound-template spelling ("dir/binding.name") is deliberately
		// NOT collapsed onto its unbound form here - that migration is owned by
		// canonicalizeLegacyBoundUnassignedRoutedWork, which rewrites the
		// persisted route explicitly rather than treating the two spellings as
		// always-already-equal at compare time.
		{"legacy bound-template spelling is not collapsed", "plasmacity/gastown.builder", "plasmacity/builder", false},
		// config accepts "builder" and "Builder" as two separate agents
		// (ValidateAgents keys on a case-sensitive {dir, binding, name}), so
		// treating them as equal here is a cross-agent work-visibility bug
		// (ga-lmy6yj), not a convenience.
		{"case-differing spellings are DISTINCT agents", "plasmacity/Builder", "plasmacity/builder", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := hookRouteIdentitiesEqual(tc.a, tc.b); got != tc.want {
				t.Errorf("hookRouteIdentitiesEqual(%q, %q) = %v, want %v", tc.a, tc.b, got, tc.want)
			}
			if got := hookRouteIdentitiesEqual(tc.b, tc.a); got != tc.want {
				t.Errorf("hookRouteIdentitiesEqual(%q, %q) = %v, want %v (reversed)", tc.b, tc.a, got, tc.want)
			}
		})
	}
}

// TestHookClaimMatchesRouteToleratesSessionNameEncoding proves the claim
// path's own predicate now shares hookRouteIdentitiesEqual, satisfying
// ga-1xaqgo.2's "display and claim paths share one route-spelling matcher"
// criterion directly against the function pc hook --claim calls.
func TestHookClaimMatchesRouteToleratesSessionNameEncoding(t *testing.T) {
	candidate := beads.Bead{
		ID:       "rt-1",
		Status:   "open",
		Metadata: beads.StringMap{"pc.routed_to": "plasmacity/builder"},
	}
	if !hookClaimMatchesRoute(candidate, []string{"plasmacity--builder"}) {
		t.Fatal("dash-encoded route target must match canonical pc.routed_to")
	}
	if hookClaimMatchesRoute(candidate, []string{"plasmacity--reviewer"}) {
		t.Fatal("a genuinely different agent must not match")
	}
}

// TestHookClaimMatchesRouteWorkflowRunTargetFallback pins issue #5900: a
// graph.v2 workflow root's pc.run_target fallback exists so a genuinely
// root-only (#2763-shape) molecule is claimable as its own unit of work, but
// the same fallback must not resurrect a fully-expanded root whose real
// children have all closed and is only waiting on workflow-finalize.
// pc.workflow_expanded distinguishes the two shapes.
func TestHookClaimMatchesRouteWorkflowRunTargetFallback(t *testing.T) {
	rootOnly := beads.Bead{
		ID:     "wf-root-only",
		Status: "open",
		Metadata: beads.StringMap{
			beadmeta.KindMetadataKey:      beadmeta.KindWorkflow,
			beadmeta.RunTargetMetadataKey: "plasmacity/builder",
		},
	}
	if !hookClaimMatchesRoute(rootOnly, []string{"plasmacity/builder"}) {
		t.Fatal("a never-expanded (#2763-shape) workflow root must still fall back to pc.run_target")
	}

	expanded := beads.Bead{
		ID:     "wf-root-expanded",
		Status: "open",
		Metadata: beads.StringMap{
			beadmeta.KindMetadataKey:             beadmeta.KindWorkflow,
			beadmeta.RunTargetMetadataKey:        "plasmacity/builder",
			beadmeta.WorkflowExpandedMetadataKey: "true",
		},
	}
	if hookClaimMatchesRoute(expanded, []string{"plasmacity/builder"}) {
		t.Fatal("a fully-expanded workflow root (pc.workflow_expanded=true) must not fall back to pc.run_target; it is only claimable via pc.routed_to")
	}

	if got := hookClaimRoute(expanded); got != "" {
		t.Fatalf("hookClaimRoute(expanded workflow root) = %q, want empty (never claimable/visible via run_target fallback)", got)
	}
	if got := hookClaimRoute(rootOnly); got != "plasmacity/builder" {
		t.Fatalf("hookClaimRoute(root-only workflow root) = %q, want %q", got, "plasmacity/builder")
	}
}

// TestHookRouteIdentitiesEqualDotAxisRegression guards against a matcher that
// only reverses the slash-encoding axis ("--" -> "/") of a session-name
// identity while leaving the dot-encoding axis ("__" -> ".") untouched. A
// route spelled with a literal dot (e.g. a bound-template identity like
// "triager.triager") must still match a session-encoded identity for the
// same agent (e.g. "triager__triager"), or the filter wrongly treats an
// agent's own routed work as belonging to someone else and drops it (ga-4wwxl7).
func TestHookRouteIdentitiesEqualDotAxisRegression(t *testing.T) {
	tests := []struct {
		name     string
		route    string
		identity string
		want     bool
	}{
		{"dot template route vs dot-encoded session identity", "triager.triager", "triager__triager", true},
		{"dir-qualified dot route vs session-encoded identity", "gastown.mayor", "gastown__mayor", true},
		{"slash route vs session-encoded slash identity (pre-existing axis)", "plasmacity/builder", "plasmacity--builder", true},
		{"combined slash+dot route vs fully session-encoded identity", "hello-world/gastown.polecat", "hello-world--gastown__polecat", true},
		{"distinct identities must not match", "plasmacity/builder", "plasmacity--reviewer", false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := hookRouteIdentitiesEqual(tt.route, tt.identity); got != tt.want {
				t.Errorf("hookRouteIdentitiesEqual(%q, %q) = %v, want %v", tt.route, tt.identity, got, tt.want)
			}
		})
	}
}

// --- hookCandidateVisible ---------------------------------------------------

func TestHookCandidateVisible(t *testing.T) {
	cases := []struct {
		name         string
		assignee     string
		routedTo     string
		identities   []string
		routeTargets []string
		want         bool
	}{
		{
			name:       "assigned to me",
			assignee:   "plasmacity/builder",
			identities: []string{"plasmacity/builder"},
			want:       true,
		},
		{
			name:       "assigned to someone else",
			assignee:   "reviewer-gm-wisp-b6tr3z",
			identities: []string{"plasmacity/builder"},
			want:       false,
		},
		{
			// Tiers 1 and 2 of the default work query select on --assignee
			// alone and never consult routed_to, so an owned crash-recovery
			// bead may legitimately carry a stale or foreign route. The
			// exemption is blanket: assignee match alone decides visibility,
			// regardless of what routed_to says.
			name:       "assigned to me, with a stale foreign route present",
			assignee:   "plasmacity/builder",
			routedTo:   "plasmacity/deployer",
			identities: []string{"plasmacity/builder"},
			want:       true,
		},
		{
			name:     "assigned to someone else, no identity context at all",
			assignee: "reviewer-gm-wisp-b6tr3z",
			want:     false,
		},
		{
			name: "unassigned and unrouted is always visible",
			want: true,
		},
		{
			name:         "unassigned, routed to me",
			routedTo:     "plasmacity/builder",
			routeTargets: []string{"plasmacity/builder"},
			want:         true,
		},
		{
			name:         "unassigned, routed to me in session-name encoding",
			routedTo:     "plasmacity/builder",
			routeTargets: []string{"plasmacity--builder"},
			want:         true,
		},
		{
			name:         "unassigned, routed to a different agent",
			routedTo:     "plasmacity/reviewer",
			routeTargets: []string{"plasmacity/builder"},
			want:         false,
		},
		{
			name:         "unassigned, routed to a different rig",
			routedTo:     "otherrig/builder",
			routeTargets: []string{"plasmacity/builder"},
			want:         false,
		},
		{
			name:     "unassigned, routed, but no route context at all",
			routedTo: "plasmacity/reviewer",
			want:     false,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			candidate := beads.Bead{ID: "vis-1", Status: "open", Assignee: tc.assignee}
			if tc.routedTo != "" {
				candidate.Metadata = beads.StringMap{"pc.routed_to": tc.routedTo}
			}
			if got := hookCandidateVisible(candidate, tc.identities, tc.routeTargets); got != tc.want {
				t.Errorf("hookCandidateVisible(assignee=%q, routedTo=%q, identities=%v, routeTargets=%v) = %v, want %v",
					tc.assignee, tc.routedTo, tc.identities, tc.routeTargets, got, tc.want)
			}
		})
	}
}

func TestHookCandidateVisibleWorkflowRunTargetFallback(t *testing.T) {
	candidate := beads.Bead{
		ID:     "wf-1",
		Status: "open",
		Metadata: beads.StringMap{
			"pc.kind":       "workflow",
			"pc.run_target": "plasmacity/builder",
		},
	}
	if !hookCandidateVisible(candidate, nil, []string{"plasmacity/builder"}) {
		t.Fatal("unrouted workflow candidate must fall back to pc.run_target, matching hookClaimMatchesRoute")
	}
	if hookCandidateVisible(candidate, nil, []string{"plasmacity/reviewer"}) {
		t.Fatal("workflow run_target for a different agent must not be visible")
	}
}

// --- filterForeignHookCandidates --------------------------------------------

func TestFilterForeignHookCandidatesFailsOpen(t *testing.T) {
	visibility := hookVisibility{Identities: []string{"plasmacity/builder"}, RouteTargets: []string{"plasmacity/builder"}}

	t.Run("empty output unchanged", func(t *testing.T) {
		if got := filterForeignHookCandidates("", visibility); got != "" {
			t.Errorf("got %q, want empty", got)
		}
	})

	t.Run("no visibility configured, output unchanged", func(t *testing.T) {
		raw := `[{"id":"x","status":"open","assignee":"someone-else"}]`
		if got := filterForeignHookCandidates(raw, hookVisibility{}); got != raw {
			t.Errorf("got %q, want unchanged %q", got, raw)
		}
	})

	t.Run("non-JSON output unchanged", func(t *testing.T) {
		raw := "hw-1  open  Fix the bug\n"
		if got := filterForeignHookCandidates(raw, visibility); got != raw {
			t.Errorf("got %q, want unchanged %q", got, raw)
		}
	})

	t.Run("non-array JSON unchanged", func(t *testing.T) {
		raw := `{"id":"x"}`
		if got := filterForeignHookCandidates(raw, visibility); got != raw {
			t.Errorf("got %q, want unchanged %q", got, raw)
		}
	})

	t.Run("non-object array item is kept", func(t *testing.T) {
		raw := `["not-an-object"]`
		var got []any
		if err := json.Unmarshal([]byte(filterForeignHookCandidates(raw, visibility)), &got); err != nil {
			t.Fatalf("unmarshal: %v", err)
		}
		if len(got) != 1 {
			t.Fatalf("got %d items, want 1 kept", len(got))
		}
	})

	t.Run("item that fails to decode as a Bead is kept", func(t *testing.T) {
		raw := `[{"id":12345,"status":"open","assignee":"someone-else"}]`
		var got []any
		if err := json.Unmarshal([]byte(filterForeignHookCandidates(raw, visibility)), &got); err != nil {
			t.Fatalf("unmarshal: %v", err)
		}
		if len(got) != 1 {
			t.Fatalf("got %d items, want 1 kept (fail-open on decode error)", len(got))
		}
	})
}

func TestFilterForeignHookCandidatesDropsForeignKeepsOwnAndUnrouted(t *testing.T) {
	candidates := []beads.Bead{
		{ID: "ga-2a46gb", Status: "open", Assignee: "plasmacity/builder"},
		{ID: "ga-77refr", Status: "in_progress", Assignee: "reviewer-gm-wisp-b6tr3z"},
		{ID: "ga-20zoji", Status: "open"},
		{ID: "ga-5hdwl6", Status: "open", Metadata: beads.StringMap{"pc.routed_to": "plasmacity/reviewer"}},
		{ID: "ga-drlztz", Status: "open", Metadata: beads.StringMap{"pc.routed_to": "otherrig/builder"}},
		{ID: "ga-same-route", Status: "open", Metadata: beads.StringMap{"pc.routed_to": "plasmacity--builder"}},
	}
	raw, err := json.Marshal(candidates)
	if err != nil {
		t.Fatalf("marshal fixture: %v", err)
	}

	visibility := hookVisibility{
		Identities:   []string{"plasmacity/builder"},
		RouteTargets: []string{"plasmacity/builder"},
	}
	got := filterForeignHookCandidates(string(raw), visibility)

	var kept []beads.Bead
	if err := json.Unmarshal([]byte(got), &kept); err != nil {
		t.Fatalf("unmarshal filtered output: %v", err)
	}
	var ids []string
	for _, b := range kept {
		ids = append(ids, b.ID)
	}
	want := []string{"ga-2a46gb", "ga-20zoji", "ga-same-route"}
	if len(ids) != len(want) {
		t.Fatalf("kept ids = %v, want %v", ids, want)
	}
	for i, id := range want {
		if ids[i] != id {
			t.Errorf("kept[%d] = %q, want %q (full: %v)", i, ids[i], id, ids)
		}
	}
}

// --- doHook integration -----------------------------------------------------

func TestDoHookVisibilityIgnoredWhenEmpty(t *testing.T) {
	runner := func(string, string) (string, error) {
		return `[{"id":"hw-1","status":"open","assignee":"someone-else"}]`, nil
	}
	var stdout, stderr bytes.Buffer
	code := doHook("bd ready", "", false, runner, &stdout, &stderr, hookVisibility{})
	if code != 0 {
		t.Fatalf("doHook() = %d, want 0 (zero-value visibility must not filter); stderr=%s", code, stderr.String())
	}
	if !bytes.Contains(stdout.Bytes(), []byte("hw-1")) {
		t.Errorf("stdout = %q, want to contain hw-1 (unfiltered)", stdout.String())
	}
}

func TestDoHookDropsForeignAssigneeUnderVisibility(t *testing.T) {
	runner := func(string, string) (string, error) {
		return `[{"id":"ga-77refr","status":"in_progress","assignee":"reviewer-gm-wisp-b6tr3z"}]`, nil
	}
	var stdout, stderr bytes.Buffer
	visibility := hookVisibility{Identities: []string{"plasmacity/builder"}, RouteTargets: []string{"plasmacity/builder"}}
	code := doHook("bd ready", "", false, runner, &stdout, &stderr, visibility)
	if code != 1 {
		t.Fatalf("doHook() = %d, want 1 (foreign assignee filtered to no-work); stdout=%s stderr=%s", code, stdout.String(), stderr.String())
	}
	if bytes.Contains(stdout.Bytes(), []byte("ga-77refr")) {
		t.Errorf("stdout = %q, must not contain the foreign-assigned candidate", stdout.String())
	}
}

func TestDoHookKeepsUnroutedUnassignedWorkUnderVisibility(t *testing.T) {
	runner := func(string, string) (string, error) {
		return `[{"id":"ga-20zoji","status":"open"}]`, nil
	}
	var stdout, stderr bytes.Buffer
	visibility := hookVisibility{Identities: []string{"plasmacity/builder"}, RouteTargets: []string{"plasmacity/builder"}}
	code := doHook("bd ready", "", false, runner, &stdout, &stderr, visibility)
	if code != 0 {
		t.Fatalf("doHook() = %d, want 0 (legacy unrouted work must stay visible); stderr=%s", code, stderr.String())
	}
	if !bytes.Contains(stdout.Bytes(), []byte("ga-20zoji")) {
		t.Errorf("stdout = %q, want to contain the unrouted candidate", stdout.String())
	}
}

// TestDoHookGa1xaqgoRegression mirrors the ga-1xaqgo.2 / ga-lmy6yj bug
// report's repro shape: a plain "pc hook" call under native-store schema
// skew (where the store's own pc.routed_to predicate silently no-ops) must
// show only this agent's own and legitimately unrouted work.
func TestDoHookGa1xaqgoRegression(t *testing.T) {
	candidates := []beads.Bead{
		{ID: "ga-2a46gb", Status: "open", Assignee: "plasmacity/builder"},
		{ID: "ga-77refr", Status: "in_progress", Assignee: "reviewer-gm-wisp-b6tr3z"},
		{ID: "ga-20zoji", Status: "open"},
		{ID: "ga-5hdwl6", Status: "open", Metadata: beads.StringMap{"pc.routed_to": "plasmacity/reviewer"}},
		{ID: "ga-drlztz", Status: "open", Metadata: beads.StringMap{"pc.routed_to": "otherrig/builder"}},
	}
	raw, err := json.Marshal(candidates)
	if err != nil {
		t.Fatalf("marshal fixture: %v", err)
	}
	runner := func(string, string) (string, error) { return string(raw), nil }
	var stdout, stderr bytes.Buffer
	visibility := hookVisibility{Identities: []string{"plasmacity/builder"}, RouteTargets: []string{"plasmacity/builder"}}
	code := doHook("bd ready", "", false, runner, &stdout, &stderr, visibility)
	if code != 0 {
		t.Fatalf("doHook() = %d, want 0; stderr=%s", code, stderr.String())
	}
	out := stdout.String()
	for _, wantID := range []string{"ga-2a46gb", "ga-20zoji"} {
		if !bytes.Contains([]byte(out), []byte(wantID)) {
			t.Errorf("stdout missing own/unrouted candidate %q: %s", wantID, out)
		}
	}
	for _, foreignID := range []string{"ga-77refr", "ga-5hdwl6", "ga-drlztz"} {
		if bytes.Contains([]byte(out), []byte(foreignID)) {
			t.Errorf("stdout leaked foreign candidate %q: %s", foreignID, out)
		}
	}
}

// --- route-target call-site wiring ------------------------------------------

// TestFilterForeignHookCandidatesPoolBaseRouteViaRoutedToIdentity pins that a
// pool slot's own QualifiedName is slot-suffixed ("plasmacity/polecat-2"), but
// the routed-pool tier matches on the BASE pool name (poolDemandTarget), so
// demand work is written with the base route. hookClaimPrimaryRouteTarget
// (agentutil.RoutedToIdentity) is what lets the slot recognize its own base
// route; hookClaimRouteTargets is the same expansion the claim path uses.
func TestFilterForeignHookCandidatesPoolBaseRouteViaRoutedToIdentity(t *testing.T) {
	base := config.Agent{Dir: "plasmacity", Name: "polecat"}
	slot := config.Agent{Dir: "plasmacity", Name: "polecat-2", PoolName: base.QualifiedName()}
	candidates := []beads.Bead{
		{ID: "ga-pool", Status: "open", Metadata: beads.StringMap{"pc.routed_to": base.QualifiedName()}},
	}
	raw, err := json.Marshal(candidates)
	if err != nil {
		t.Fatalf("marshal fixture: %v", err)
	}

	// The explicit-arg path blanks PC_TEMPLATE, so this is the full
	// route-target set a slot agent gets.
	routeTargets := hookClaimRouteTargets(hookClaimPrimaryRouteTarget(&slot), slot.QualifiedName(), "")
	var kept []beads.Bead
	if err := json.Unmarshal([]byte(filterForeignHookCandidates(string(raw), hookVisibility{RouteTargets: routeTargets})), &kept); err != nil {
		t.Fatalf("unmarshal filtered output: %v", err)
	}
	if len(kept) != 1 {
		t.Fatalf("dropped the pool slot's own base-route work: routeTargets=%v kept=%v", routeTargets, kept)
	}

	// Negative control: it is RoutedToIdentity doing the work, not the
	// slot-suffixed qualified name, which must NOT match on its own. If this
	// stops failing, the test above has gone vacuous.
	var keptNarrow []beads.Bead
	narrow := filterForeignHookCandidates(string(raw), hookVisibility{RouteTargets: []string{slot.QualifiedName()}})
	if err := json.Unmarshal([]byte(narrow), &keptNarrow); err != nil {
		t.Fatalf("unmarshal filtered output: %v", err)
	}
	if len(keptNarrow) != 0 {
		t.Errorf("slot-suffixed name matched the base route on its own: kept %v", keptNarrow)
	}
}

// TestFilterForeignHookCandidatesLegacyWorkflowControlAliasMatched pins that
// buildWorkQuery actively probes the legacy "<rig>/workflow-control" spelling
// (legacyWorkflowControlQualifiedName), so a bead can carry that route.
// hookClaimIdentityCandidates is what expands a raw identity into that alias.
func TestFilterForeignHookCandidatesLegacyWorkflowControlAliasMatched(t *testing.T) {
	candidates := []beads.Bead{
		{ID: "ga-legacy", Status: "open", Metadata: beads.StringMap{"pc.routed_to": "plasmacity/workflow-control"}},
	}
	raw, err := json.Marshal(candidates)
	if err != nil {
		t.Fatalf("marshal fixture: %v", err)
	}

	identities := hookClaimIdentityCandidates("plasmacity/control-dispatcher")
	var kept []beads.Bead
	if err := json.Unmarshal([]byte(filterForeignHookCandidates(string(raw), hookVisibility{RouteTargets: identities})), &kept); err != nil {
		t.Fatalf("unmarshal filtered output: %v", err)
	}
	if len(kept) != 1 {
		t.Fatalf("dropped legacy workflow-control work: identities=%v kept=%v", identities, kept)
	}

	// Negative control: the unexpanded name alone does not carry the alias.
	var keptNarrow []beads.Bead
	narrow := filterForeignHookCandidates(string(raw), hookVisibility{RouteTargets: []string{"plasmacity/control-dispatcher"}})
	if err := json.Unmarshal([]byte(narrow), &keptNarrow); err != nil {
		t.Fatalf("unmarshal filtered output: %v", err)
	}
	if len(keptNarrow) != 0 {
		t.Errorf("unexpanded identity matched the legacy alias: kept %v", keptNarrow)
	}
}
