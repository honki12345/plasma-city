package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/honki12345/plasma-city/internal/beads"
)

const workflowRulesTestFormula = `
formula = "card-flow"
description = "A card flow."

[requires]
formula_compiler = ">=2.0.0"

[metadata]
rules_describe = "../assets/scripts/describe.sh"

[vars.fast]
default = "yes"

[vars.worker]
default = "pack.worker"

[[steps]]
id = "build"
title = "Build"
metadata = { "pc.run_target" = "{{worker}}", "rules.phase" = "P1", "rules.done" = "built" }

[[steps]]
id = "loop"
title = "Check"
needs = ["build"]

[steps.check]
max_attempts = 3

[steps.check.check]
mode = "exec"
path = "../assets/scripts/describe.sh"

[[steps.children]]
id = "verify"
title = "Verify"

[[steps]]
id = "ship"
title = "Ship"
needs = ["loop"]
condition = "{{fast}} == yes"

[steps.gate]
type = "human"
id = "ship-approval"
`

func writeWorkflowRulesPack(t *testing.T, describe string) string {
	t.Helper()
	pack := t.TempDir()
	formulas := filepath.Join(pack, "formulas")
	scripts := filepath.Join(pack, "assets", "scripts")
	for _, d := range []string{formulas, scripts} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	writeTestFormula(t, formulas, "card-flow", workflowRulesTestFormula)
	if err := os.WriteFile(filepath.Join(scripts, "describe.sh"), []byte(describe), 0o755); err != nil {
		t.Fatal(err)
	}
	return formulas
}

func getWorkflowRules(t *testing.T, state *fakeState) WorkflowRulesResponse {
	t.Helper()
	h := newTestCityHandler(t, state)
	req := httptest.NewRequest(http.MethodGet, cityURL(state, "/workflow-rules"), nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200: %s", rec.Code, rec.Body.String())
	}
	var resp WorkflowRulesResponse
	if err := json.NewDecoder(rec.Body).Decode(&resp); err != nil {
		t.Fatalf("decode: %v", err)
	}
	return resp
}

func TestWorkflowRulesDescribesFormulaAndPackRules(t *testing.T) {
	state := newFakeState(t)
	state.cityBeadStore = beads.NewMemStore()
	state.cfg.FormulaLayers.City = []string{writeWorkflowRulesPack(t,
		"#!/bin/sh\necho '{\"schema\":\"plasmacity.rules.v1\",\"phases\":[\"P1\"],\"rules\":[{\"phase\":\"P1\",\"verdict\":\"built\",\"action\":\"go\"}]}'\n")}

	resp := getWorkflowRules(t, state)
	if len(resp.Formulas) != 1 {
		t.Fatalf("formulas = %+v, want 1", resp.Formulas)
	}
	f := resp.Formulas[0]
	if f.Name != "card-flow" || f.RulesError != "" {
		t.Fatalf("name=%q rules_error=%q", f.Name, f.RulesError)
	}
	if f.Rules["schema"] != "plasmacity.rules.v1" {
		t.Fatalf("rules = %+v, want the describe output verbatim", f.Rules)
	}
	byID := map[string]WorkflowRuleStep{}
	for _, s := range f.Steps {
		byID[s.ID] = s
	}
	if got := byID["build"]; got.Target != "pack.worker" || got.Metadata["rules.phase"] != "P1" {
		t.Fatalf("build = %+v, want target from var default and rules metadata", got)
	}
	if got := byID["loop"]; got.Kind != "check" || got.MaxAttempts != 3 {
		t.Fatalf("loop = %+v, want check with max_attempts 3", got)
	}
	if got := byID["verify"]; got.Parent != "loop" {
		t.Fatalf("verify parent = %q, want loop", got.Parent)
	}
	if got := byID["ship"]; got.Gate == nil || got.Gate.Type != "human" || got.Condition == "" {
		t.Fatalf("ship = %+v, want a human gate and its condition", got)
	}
}

func TestWorkflowRulesReportsDescribeFailureWithoutFailingTheView(t *testing.T) {
	state := newFakeState(t)
	state.cityBeadStore = beads.NewMemStore()
	state.cfg.FormulaLayers.City = []string{writeWorkflowRulesPack(t, "#!/bin/sh\necho broken >&2\nexit 3\n")}

	resp := getWorkflowRules(t, state)
	if len(resp.Formulas) != 1 || resp.Formulas[0].RulesError == "" || !resp.Partial {
		t.Fatalf("resp = %+v, want the formula with rules_error and partial", resp)
	}
	if len(resp.Formulas[0].Steps) == 0 {
		t.Fatal("steps missing; the workflow must still render without rules")
	}
}

func TestWorkflowRulesPlacesCardsOnTheirCurrentStep(t *testing.T) {
	state := newFakeState(t)
	store := beads.NewMemStore()
	state.cityBeadStore = store
	state.cfg.FormulaLayers.City = []string{writeWorkflowRulesPack(t, "#!/bin/sh\necho '{}'\n")}

	root, err := store.Create(beads.Bead{Title: "card-flow", Metadata: map[string]string{
		"pc.kind": "workflow", "pc.formula_name": "card-flow", "pc.var.fast": "yes", "pc.source_bead_id": "",
	}})
	if err != nil {
		t.Fatal(err)
	}
	mk := func(ref, status, attempt string, typ string) beads.Bead {
		meta := map[string]string{"pc.root_bead_id": root.ID, "pc.step_ref": ref}
		if attempt != "" {
			meta["pc.attempt"] = attempt
		}
		b, err := store.Create(beads.Bead{Title: ref, Type: typ, Metadata: meta})
		if err != nil {
			t.Fatal(err)
		}
		if status != "open" {
			if err := store.Update(b.ID, beads.UpdateOpts{Status: &status}); err != nil {
				t.Fatal(err)
			}
		}
		return b
	}
	mk("card-flow.build", "closed", "", "task")
	mk("card-flow.loop.iteration.2.verify", "in_progress", "2", "task")
	gate := mk("card-flow.gate-ship", "open", "", "gate")
	ship := mk("card-flow.ship", "open", "", "task")
	if err := store.DepAdd(ship.ID, gate.ID, "blocks"); err != nil {
		t.Fatal(err)
	}

	resp := getWorkflowRules(t, state)
	cards := resp.Formulas[0].Cards
	if len(cards) != 1 {
		t.Fatalf("cards = %+v, want 1", cards)
	}
	c := cards[0]
	if c.Attempt != 2 || c.Vars["fast"] != "yes" {
		t.Fatalf("card = %+v, want attempt 2 and vars", c)
	}
	// verify is in progress; the gate only counts once ship has no other open blocker,
	// which is true here, so the card is both verifying and waiting on the human gate.
	want := map[string]bool{"verify": true, "gate:ship": true}
	if len(c.Current) != len(want) {
		t.Fatalf("current = %v, want %v", c.Current, want)
	}
	for _, s := range c.Current {
		if !want[s] {
			t.Fatalf("current = %v, want %v", c.Current, want)
		}
	}
}

func TestAuthoredStepID(t *testing.T) {
	for _, tc := range []struct {
		ref, want string
		gate      bool
	}{
		{"f.build", "build", false},
		{"f.loop.iteration.2.verify", "verify", false},
		{"f.loop.iteration.2", "loop", false},
		{"f.gate-ship", "ship", true},
		{"f.loop-scope-check", "", false},
		{"f.loop.spec", "", false},
		{"f.workflow-finalize", "", false},
	} {
		got, gate := authoredStepID("f", tc.ref)
		if got != tc.want || gate != tc.gate {
			t.Errorf("authoredStepID(%q) = %q,%v want %q,%v", tc.ref, got, gate, tc.want, tc.gate)
		}
	}
}
