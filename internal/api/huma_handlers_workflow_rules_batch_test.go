package api

import (
	"encoding/json"
	"fmt"
	"sync"
	"testing"

	"github.com/honki12345/plasma-city/internal/beads"
	"github.com/honki12345/plasma-city/internal/config"
)

// countingWorkflowStore counts the reads the workflow & rules view makes. It
// embeds the Store interface, so optional batch capabilities of the wrapped
// store are hidden: this is a store that can only be asked one id at a time.
type countingWorkflowStore struct {
	beads.Store
	mu          sync.Mutex
	rootLists   int
	memberLists int
	gets        int
	depLists    int
	depBatches  int
	getBatches  int
}

func (c *countingWorkflowStore) List(q beads.ListQuery) ([]beads.Bead, error) {
	c.mu.Lock()
	switch {
	case q.Metadata["pc.kind"] == "workflow":
		c.rootLists++
	case q.Metadata["pc.root_bead_id"] != "":
		c.memberLists++
	}
	c.mu.Unlock()
	return c.Store.List(q)
}

func (c *countingWorkflowStore) Get(id string) (beads.Bead, error) {
	c.mu.Lock()
	c.gets++
	c.mu.Unlock()
	return c.Store.Get(id)
}

func (c *countingWorkflowStore) DepList(id, direction string) ([]beads.Dep, error) {
	c.mu.Lock()
	c.depLists++
	c.mu.Unlock()
	return c.Store.DepList(id, direction)
}

// batchingWorkflowStore is countingWorkflowStore plus the batch reads a
// bd-backed store offers (bd dep list <ids...>, bd show <ids...>).
type batchingWorkflowStore struct {
	*countingWorkflowStore
	mem *beads.MemStore
}

func (b *batchingWorkflowStore) DepListBatch(ids []string) (map[string][]beads.Dep, error) {
	b.mu.Lock()
	b.depBatches++
	b.mu.Unlock()
	return b.mem.DepListBatch(ids)
}

func (b *batchingWorkflowStore) GetExactBatch(ids []string) (map[string]beads.Bead, []string, error) {
	b.mu.Lock()
	b.getBatches++
	b.mu.Unlock()
	found := map[string]beads.Bead{}
	var unresolved []string
	for _, id := range ids {
		got, err := b.mem.Get(id)
		if err != nil {
			unresolved = append(unresolved, id)
			continue
		}
		found[id] = got
	}
	return found, unresolved, nil
}

// seedStalledCardRun creates a source card and a card-flow run whose steps
// are all open and chained (each blocked by the one before) with nothing in
// progress - the shape of an inbox card on a paused city, which is the shape
// that sent the view through a DepList and a Get per step.
func seedStalledCardRun(t *testing.T, store beads.Store, n, steps int) {
	t.Helper()
	seedCardRun(t, store, n, steps, false)
}

// seedGatedCardRun is seedStalledCardRun with a human gate guarding "ship".
func seedGatedCardRun(t *testing.T, store beads.Store, n, steps int) {
	t.Helper()
	seedCardRun(t, store, n, steps, true)
}

func seedCardRun(t *testing.T, store beads.Store, n, steps int, gated bool) {
	t.Helper()
	src, err := store.Create(beads.Bead{Title: fmt.Sprintf("card %d", n)})
	if err != nil {
		t.Fatal(err)
	}
	root, err := store.Create(beads.Bead{Title: "card-flow", Metadata: map[string]string{
		"pc.kind": "workflow", "pc.formula_name": "card-flow", "pc.source_bead_id": src.ID,
	}})
	if err != nil {
		t.Fatal(err)
	}
	if err := store.Update(root.ID, beads.UpdateOpts{Status: ptrStr("in_progress")}); err != nil {
		t.Fatal(err)
	}
	refs := []string{"card-flow.build", "card-flow.loop.iteration.1.verify", "card-flow.ship"}
	if gated {
		refs = []string{"card-flow.build", "card-flow.loop.iteration.1.verify", "card-flow.gate-ship", "card-flow.ship"}
	}
	prev := ""
	for i := 0; i < steps; i++ {
		ref := refs[i%len(refs)]
		typ := "task"
		if ref == "card-flow.gate-ship" {
			typ = "gate"
		}
		b, err := store.Create(beads.Bead{Title: ref, Type: typ, Metadata: map[string]string{
			"pc.root_bead_id": root.ID, "pc.step_ref": ref,
		}})
		if err != nil {
			t.Fatal(err)
		}
		if prev != "" {
			if err := store.DepAdd(b.ID, prev, "blocks"); err != nil {
				t.Fatal(err)
			}
		}
		prev = b.ID
	}
}

func ptrStr(s string) *string { return &s }

func workflowRulesCardsJSON(t *testing.T, resp WorkflowRulesResponse) string {
	t.Helper()
	if len(resp.Formulas) != 1 {
		t.Fatalf("formulas = %+v, want 1", resp.Formulas)
	}
	cards := resp.Formulas[0].Cards
	// Timestamps come from two separately seeded stores; everything else
	// must match exactly.
	for i := range cards {
		cards[i].StartedAt, cards[i].UpdatedAt = "", ""
		for j := range cards[i].Steps {
			cards[i].Steps[j].UpdatedAt = ""
		}
	}
	out, err := json.Marshal(cards)
	if err != nil {
		t.Fatal(err)
	}
	return string(out)
}

// TestWorkflowRulesBatchesStepReads pins the calabii fix: with batch reads
// available the view answers a stalled card from one dep batch and one bead
// batch instead of a DepList and a Get per step, and the cards come out
// exactly as the per-id walk places them.
func TestWorkflowRulesBatchesStepReads(t *testing.T) {
	const runs, steps = 3, 12
	formulas := writeWorkflowRulesPack(t, "#!/bin/sh\necho '{}'\n")

	perID := &countingWorkflowStore{Store: beads.NewMemStore()}
	for n := 0; n < runs; n++ {
		seedStalledCardRun(t, perID, n, steps)
	}
	seedGatedCardRun(t, perID, runs, steps)
	plainState := newFakeState(t)
	plainState.cityBeadStore = perID
	plainState.cfg.FormulaLayers.City = []string{formulas}
	want := workflowRulesCardsJSON(t, getWorkflowRules(t, plainState))
	if perID.depLists < runs*steps/2 {
		t.Fatalf("per-id store saw %d DepList calls; the fixture no longer exercises the per-step walk", perID.depLists)
	}

	mem := beads.NewMemStore()
	batched := &batchingWorkflowStore{countingWorkflowStore: &countingWorkflowStore{Store: mem}, mem: mem}
	for n := 0; n < runs; n++ {
		seedStalledCardRun(t, batched, n, steps)
	}
	seedGatedCardRun(t, batched, runs, steps)
	batchedState := newFakeState(t)
	batchedState.cityBeadStore = batched
	batchedState.cfg.FormulaLayers.City = []string{formulas}
	got := workflowRulesCardsJSON(t, getWorkflowRules(t, batchedState))

	if got != want {
		t.Fatalf("batched cards differ from the per-id walk\n got: %s\nwant: %s", got, want)
	}
	if batched.depLists != 0 || batched.gets != 0 {
		t.Fatalf("batched store saw %d DepList and %d Get calls, want 0 (everything from the batches)", batched.depLists, batched.gets)
	}
	if batched.depBatches != 1 || batched.getBatches != 1 {
		t.Fatalf("batches = %d dep / %d get, want one each", batched.depBatches, batched.getBatches)
	}
	if batched.rootLists != 1 || batched.memberLists != runs+1 {
		t.Fatalf("lists = %d roots / %d members, want 1 / %d", batched.rootLists, batched.memberLists, runs+1)
	}
}

// TestWorkflowRulesScansSharedCityStoreOnce: rigs registered with
// beads = "city" share the city store. Even when a State hands that same
// store back under each rig name, the view lists the city's runs once.
func TestWorkflowRulesScansSharedCityStoreOnce(t *testing.T) {
	state := newFakeState(t)
	store := &countingWorkflowStore{Store: beads.NewMemStore()}
	state.cityBeadStore = store
	state.stores = map[string]beads.Store{}
	for i := 1; i <= 5; i++ {
		name := fmt.Sprintf("repo%d", i)
		state.cfg.Rigs = append(state.cfg.Rigs, config.Rig{Name: name, Path: "/tmp/" + name, Beads: config.RigBeadsCity})
		state.stores[name] = store
	}
	state.cfg.FormulaLayers.City = []string{writeWorkflowRulesPack(t, "#!/bin/sh\necho '{}'\n")}
	seedStalledCardRun(t, store, 0, 4)

	resp := getWorkflowRules(t, state)
	if n := len(resp.Formulas[0].Cards); n != 1 {
		t.Fatalf("cards = %d, want 1", n)
	}
	if store.rootLists != 1 {
		t.Fatalf("root lists = %d, want 1 (the shared city store scanned once)", store.rootLists)
	}
	for _, info := range workflowStores(state) {
		if info.scopeKind == "rig" {
			t.Fatalf("workflowStores listed %s; beads=\"city\" rigs have no store of their own", info.ref)
		}
	}
}

// TestWorkflowRulesCapsRunsBeforeReadingThem: only the runs the view shows
// (30 per formula) are read.
func TestWorkflowRulesCapsRunsBeforeReadingThem(t *testing.T) {
	state := newFakeState(t)
	store := &countingWorkflowStore{Store: beads.NewMemStore()}
	state.cityBeadStore = store
	state.cfg.FormulaLayers.City = []string{writeWorkflowRulesPack(t, "#!/bin/sh\necho '{}'\n")}
	for n := 0; n < workflowRuleRunsPerFormula+7; n++ {
		seedStalledCardRun(t, store, n, 1)
	}
	resp := getWorkflowRules(t, state)
	if n := len(resp.Formulas[0].Cards); n != workflowRuleRunsPerFormula {
		t.Fatalf("cards = %d, want %d", n, workflowRuleRunsPerFormula)
	}
	if store.memberLists != workflowRuleRunsPerFormula {
		t.Fatalf("member lists = %d, want %d (runs past the cap are never read)", store.memberLists, workflowRuleRunsPerFormula)
	}
}
