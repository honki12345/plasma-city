package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/honki12345/plasma-city/internal/beads"
	convoycore "github.com/honki12345/plasma-city/internal/convoy"
)

func TestGraphTable(t *testing.T) {
	store := beads.NewMemStore()
	_, _ = store.Create(beads.Bead{Title: "setup DB"})      // pc-1
	_, _ = store.Create(beads.Bead{Title: "add migration"}) // pc-2
	_, _ = store.Create(beads.Bead{Title: "deploy"})        // pc-3
	_ = store.Close("pc-3")

	// pc-2 blocked by pc-1.
	_ = store.DepAdd("pc-2", "pc-1", "blocks")

	var stdout, stderr bytes.Buffer
	code := doGraph(graphStoresOver(store, nil), []string{"pc-1", "pc-2", "pc-3"}, graphOpts{}, &stdout, &stderr)
	if code != 0 {
		t.Fatalf("doGraph = %d, want 0; stderr: %s", code, stderr.String())
	}
	out := stdout.String()

	// Header.
	if !strings.Contains(out, "BEAD") || !strings.Contains(out, "BLOCKED BY") {
		t.Errorf("missing table header; got:\n%s", out)
	}
	// pc-1 should be ready (no blockers, not closed).
	if !strings.Contains(out, "pc-1") {
		t.Errorf("missing pc-1 in output:\n%s", out)
	}
	// pc-2 should be blocked by pc-1 — check the pc-2 line specifically.
	for _, line := range strings.Split(out, "\n") {
		if strings.Contains(line, "pc-2") {
			if !strings.Contains(line, "pc-1") {
				t.Errorf("pc-2 row should show pc-1 as blocker:\n%s", out)
			}
			break
		}
	}
	// pc-3 should show "done".
	if !strings.Contains(out, "done") {
		t.Errorf("closed bead should show done:\n%s", out)
	}
	// Summary line.
	if !strings.Contains(out, "3 bead(s)") {
		t.Errorf("missing summary line:\n%s", out)
	}
}

func TestGraphJSON(t *testing.T) {
	store := beads.NewMemStore()
	_, _ = store.Create(beads.Bead{Title: "setup DB"})      // pc-1
	_, _ = store.Create(beads.Bead{Title: "add migration"}) // pc-2
	_ = store.DepAdd("pc-2", "pc-1", "blocks")

	var stdout, stderr bytes.Buffer
	code := doGraph(graphStoresOver(store, nil), []string{"pc-1", "pc-2"}, graphOpts{JSON: true}, &stdout, &stderr)
	if code != 0 {
		t.Fatalf("doGraph --json = %d, want 0; stderr: %s", code, stderr.String())
	}
	lines := strings.Split(strings.TrimSuffix(stdout.String(), "\n"), "\n")
	if len(lines) != 1 {
		t.Fatalf("stdout lines = %d, want 1: %q", len(lines), stdout.String())
	}
	var payload graphJSONResult
	if err := json.Unmarshal(stdout.Bytes(), &payload); err != nil {
		t.Fatalf("stdout is not JSON: %v\n%s", err, stdout.String())
	}
	if payload.SchemaVersion != "1" || !payload.OK {
		t.Fatalf("payload metadata = %+v", payload)
	}
	if payload.Summary.Total != 2 || payload.Summary.Ready != 1 || payload.Summary.Blocked != 1 {
		t.Fatalf("summary = %+v, want total=2 ready=1 blocked=1", payload.Summary)
	}
	if len(payload.Nodes) != 2 || payload.Nodes[1].ID != "pc-2" || len(payload.Nodes[1].OpenBlockers) != 1 {
		t.Fatalf("nodes = %+v, want pc-2 with one open blocker", payload.Nodes)
	}
}

func TestGraphMermaid(t *testing.T) {
	store := beads.NewMemStore()
	_, _ = store.Create(beads.Bead{Title: "task A"}) // pc-1
	_, _ = store.Create(beads.Bead{Title: "task B"}) // pc-2
	_ = store.DepAdd("pc-2", "pc-1", "blocks")

	var stdout, stderr bytes.Buffer
	code := doGraph(graphStoresOver(store, nil), []string{"pc-1", "pc-2"}, graphOpts{Mermaid: true}, &stdout, &stderr)
	if code != 0 {
		t.Fatalf("doGraph mermaid = %d, want 0; stderr: %s", code, stderr.String())
	}
	out := stdout.String()

	if !strings.Contains(out, "graph TD") {
		t.Errorf("missing mermaid header:\n%s", out)
	}
	// Edge: pc-1 --> pc-2
	if !strings.Contains(out, "pc-1 --> pc-2") {
		t.Errorf("missing dep edge:\n%s", out)
	}
}

func TestGraphConvoyExpansion(t *testing.T) {
	store := beads.NewMemStore()
	_, _ = store.Create(beads.Bead{Title: "my convoy", Type: "convoy"}) // pc-1
	_, _ = store.Create(beads.Bead{Title: "child A", ParentID: "pc-1"}) // pc-2
	_, _ = store.Create(beads.Bead{Title: "child B", ParentID: "pc-1"}) // pc-3

	var stdout, stderr bytes.Buffer
	code := doGraph(graphStoresOver(store, nil), []string{"pc-1"}, graphOpts{}, &stdout, &stderr)
	if code != 0 {
		t.Fatalf("doGraph convoy = %d, want 0; stderr: %s", code, stderr.String())
	}
	out := stdout.String()

	// Should expand to children, not show the convoy itself.
	if strings.Contains(out, "my convoy") {
		t.Errorf("convoy bead should be expanded, not shown:\n%s", out)
	}
	if !strings.Contains(out, "child A") || !strings.Contains(out, "child B") {
		t.Errorf("should show convoy children:\n%s", out)
	}
}

func TestGraphConvoyExpansionUsesTracksDependencies(t *testing.T) {
	store := beads.NewMemStore()
	_, _ = store.Create(beads.Bead{Title: "my convoy", Type: "convoy"}) // pc-1
	_, _ = store.Create(beads.Bead{Title: "child A"})                   // pc-2
	_, _ = store.Create(beads.Bead{Title: "child B"})                   // pc-3
	if err := store.DepAdd("pc-1", "pc-2", "tracks"); err != nil {
		t.Fatalf("DepAdd child A: %v", err)
	}
	if err := store.DepAdd("pc-1", "pc-3", "tracks"); err != nil {
		t.Fatalf("DepAdd child B: %v", err)
	}

	var stdout, stderr bytes.Buffer
	code := doGraph(graphStoresOver(store, nil), []string{"pc-1"}, graphOpts{}, &stdout, &stderr)
	if code != 0 {
		t.Fatalf("doGraph convoy = %d, want 0; stderr: %s", code, stderr.String())
	}
	out := stdout.String()

	if strings.Contains(out, "my convoy") {
		t.Errorf("convoy bead should be expanded, not shown:\n%s", out)
	}
	if !strings.Contains(out, "child A") || !strings.Contains(out, "child B") {
		t.Errorf("should show tracks-based convoy children:\n%s", out)
	}
}

func TestGraphEpicIsTreatedAsOrdinaryBead(t *testing.T) {
	store := beads.NewMemStore()
	_, _ = store.Create(beads.Bead{Title: "my epic", Type: "epic"})     // pc-1
	_, _ = store.Create(beads.Bead{Title: "story 1", ParentID: "pc-1"}) // pc-2
	_, _ = store.Create(beads.Bead{Title: "story 2", ParentID: "pc-1"}) // pc-3

	var stdout, stderr bytes.Buffer
	code := doGraph(graphStoresOver(store, nil), []string{"pc-1"}, graphOpts{}, &stdout, &stderr)
	if code != 0 {
		t.Fatalf("doGraph epic = %d, want 0; stderr: %s", code, stderr.String())
	}
	out := stdout.String()

	if !strings.Contains(out, "my epic") {
		t.Errorf("should show epic bead itself:\n%s", out)
	}
	if strings.Contains(out, "story 1") || strings.Contains(out, "story 2") {
		t.Errorf("epic children should not be expanded:\n%s", out)
	}
	if !strings.Contains(stderr.String(), "treated as an ordinary bead") {
		t.Errorf("stderr = %q, want epic note", stderr.String())
	}
}

func TestGraphMissingArgs(t *testing.T) {
	store := beads.NewMemStore()

	var stdout, stderr bytes.Buffer
	code := doGraph(graphStoresOver(store, nil), nil, graphOpts{}, &stdout, &stderr)
	if code != 1 {
		t.Fatalf("doGraph no args = %d, want 1", code)
	}
	if !strings.Contains(stderr.String(), "missing") {
		t.Errorf("stderr = %q, want missing-args message", stderr.String())
	}
}

func TestGraphEmptyConvoy(t *testing.T) {
	store := beads.NewMemStore()
	_, _ = store.Create(beads.Bead{Title: "empty convoy", Type: "convoy"}) // pc-1

	var stdout, stderr bytes.Buffer
	code := doGraph(graphStoresOver(store, nil), []string{"pc-1"}, graphOpts{}, &stdout, &stderr)
	if code != 0 {
		t.Fatalf("doGraph empty convoy = %d, want 0; stderr: %s", code, stderr.String())
	}
	if !strings.Contains(stdout.String(), "No beads to graph") {
		t.Errorf("stdout = %q, want empty-graph message", stdout.String())
	}
}

func TestGraphDepsFilteredToSet(t *testing.T) {
	store := beads.NewMemStore()
	_, _ = store.Create(beads.Bead{Title: "task A"}) // pc-1
	_, _ = store.Create(beads.Bead{Title: "task B"}) // pc-2
	_, _ = store.Create(beads.Bead{Title: "task C"}) // pc-3

	// pc-2 depends on pc-1 and pc-3.
	_ = store.DepAdd("pc-2", "pc-1", "blocks")
	_ = store.DepAdd("pc-2", "pc-3", "blocks")

	// Only graph pc-1 and pc-2 — pc-3 dep should be filtered out.
	var stdout, stderr bytes.Buffer
	code := doGraph(graphStoresOver(store, nil), []string{"pc-1", "pc-2"}, graphOpts{}, &stdout, &stderr)
	if code != 0 {
		t.Fatalf("doGraph = %d, want 0; stderr: %s", code, stderr.String())
	}
	out := stdout.String()

	// pc-2's blocked-by should show pc-1 but NOT pc-3.
	lines := strings.Split(out, "\n")
	for _, line := range lines {
		if strings.Contains(line, "pc-2") && strings.Contains(line, "pc-3") {
			t.Errorf("pc-3 should be filtered out (not in set):\n%s", out)
		}
	}
	// Summary: 1 ready (pc-1), 1 blocked (pc-2), 0 closed.
	if !strings.Contains(out, "1 ready") {
		t.Errorf("expected 1 ready:\n%s", out)
	}
}

func TestGraphMermaidClosedStyle(t *testing.T) {
	store := beads.NewMemStore()
	_, _ = store.Create(beads.Bead{Title: "done task"}) // pc-1
	_ = store.Close("pc-1")
	_, _ = store.Create(beads.Bead{Title: "ready task"}) // pc-2

	var stdout, stderr bytes.Buffer
	code := doGraph(graphStoresOver(store, nil), []string{"pc-1", "pc-2"}, graphOpts{Mermaid: true}, &stdout, &stderr)
	if code != 0 {
		t.Fatalf("doGraph mermaid = %d, want 0", code)
	}
	out := stdout.String()

	// Closed bead gets green style.
	if !strings.Contains(out, "style pc-1 fill:#90EE90") {
		t.Errorf("missing green style for closed bead:\n%s", out)
	}
	// Ready bead gets gold style.
	if !strings.Contains(out, "style pc-2 fill:#FFD700") {
		t.Errorf("missing gold style for ready bead:\n%s", out)
	}
}

func TestGraphMermaidLabelEscaping(t *testing.T) {
	store := beads.NewMemStore()
	_, _ = store.Create(beads.Bead{Title: `fix "quotes" issue`}) // pc-1

	var stdout, stderr bytes.Buffer
	code := doGraph(graphStoresOver(store, nil), []string{"pc-1"}, graphOpts{Mermaid: true}, &stdout, &stderr)
	if code != 0 {
		t.Fatalf("doGraph = %d, want 0", code)
	}
	out := stdout.String()

	// Double quotes in titles should be escaped to single quotes in the label.
	if !strings.Contains(out, "'quotes'") {
		t.Errorf("should use single quotes for escaped title:\n%s", out)
	}
}

func TestGraphClosedBlockerIsReady(t *testing.T) {
	store := beads.NewMemStore()
	_, _ = store.Create(beads.Bead{Title: "prereq"})    // pc-1
	_, _ = store.Create(beads.Bead{Title: "main task"}) // pc-2
	_ = store.DepAdd("pc-2", "pc-1", "blocks")

	// Close the blocker — pc-2 should now be ready.
	_ = store.Close("pc-1")

	var stdout, stderr bytes.Buffer
	code := doGraph(graphStoresOver(store, nil), []string{"pc-1", "pc-2"}, graphOpts{}, &stdout, &stderr)
	if code != 0 {
		t.Fatalf("doGraph = %d, want 0; stderr: %s", code, stderr.String())
	}
	out := stdout.String()

	// pc-2 should show as ready (blocker is closed).
	if !strings.Contains(out, "1 ready") {
		t.Errorf("pc-2 should be ready when blocker is closed:\n%s", out)
	}
	// pc-1 should show as done.
	if !strings.Contains(out, "done") {
		t.Errorf("pc-1 should show done:\n%s", out)
	}
	// Summary: 1 done, 1 ready, 0 blocked.
	if strings.Contains(out, "1 blocked") {
		t.Errorf("no beads should be blocked:\n%s", out)
	}
}

func TestGraphDeduplicate(t *testing.T) {
	store := beads.NewMemStore()
	_, _ = store.Create(beads.Bead{Title: "task A"}) // pc-1

	var stdout, stderr bytes.Buffer
	// Pass same ID twice — should only appear once.
	code := doGraph(graphStoresOver(store, nil), []string{"pc-1", "pc-1"}, graphOpts{}, &stdout, &stderr)
	if code != 0 {
		t.Fatalf("doGraph = %d, want 0", code)
	}
	if !strings.Contains(stdout.String(), "1 bead(s)") {
		t.Errorf("duplicate ID should be deduplicated:\n%s", stdout.String())
	}
}

func TestGraphTree(t *testing.T) {
	store := beads.NewMemStore()
	_, _ = store.Create(beads.Bead{Title: "setup DB"})      // pc-1
	_, _ = store.Create(beads.Bead{Title: "add migration"}) // pc-2
	_, _ = store.Create(beads.Bead{Title: "deploy"})        // pc-3
	_ = store.Close("pc-1")

	// pc-2 blocked by pc-1, pc-3 blocked by pc-2.
	_ = store.DepAdd("pc-2", "pc-1", "blocks")
	_ = store.DepAdd("pc-3", "pc-2", "blocks")

	var stdout, stderr bytes.Buffer
	code := doGraph(graphStoresOver(store, nil), []string{"pc-1", "pc-2", "pc-3"}, graphOpts{Tree: true}, &stdout, &stderr)
	if code != 0 {
		t.Fatalf("doGraph tree = %d, want 0; stderr: %s", code, stderr.String())
	}
	out := stdout.String()

	// Root node (pc-1, closed) should use checkmark icon.
	if !strings.Contains(out, "✓ pc-1: setup DB") {
		t.Errorf("root should show ✓ icon for closed bead:\n%s", out)
	}
	// pc-2 should appear as child with tree connector.
	if !strings.Contains(out, "└── ○ pc-2: add migration") {
		t.Errorf("pc-2 should be tree child of pc-1:\n%s", out)
	}
	// pc-3 should be nested under pc-2.
	if !strings.Contains(out, "└── ○ pc-3: deploy") {
		t.Errorf("pc-3 should be tree child of pc-2:\n%s", out)
	}
	// Summary line.
	if !strings.Contains(out, "3 bead(s)") {
		t.Errorf("missing summary:\n%s", out)
	}
}

func TestGraphTreeMultipleRoots(t *testing.T) {
	store := beads.NewMemStore()
	_, _ = store.Create(beads.Bead{Title: "root A"})  // pc-1
	_, _ = store.Create(beads.Bead{Title: "root B"})  // pc-2
	_, _ = store.Create(beads.Bead{Title: "child A"}) // pc-3

	// pc-3 blocked by pc-1 only.
	_ = store.DepAdd("pc-3", "pc-1", "blocks")

	var stdout, stderr bytes.Buffer
	code := doGraph(graphStoresOver(store, nil), []string{"pc-1", "pc-2", "pc-3"}, graphOpts{Tree: true}, &stdout, &stderr)
	if code != 0 {
		t.Fatalf("doGraph tree = %d, want 0; stderr: %s", code, stderr.String())
	}
	out := stdout.String()

	// Both pc-1 and pc-2 should be roots (no indent, no connector).
	if !strings.Contains(out, "○ pc-1: root A") {
		t.Errorf("pc-1 should be a root:\n%s", out)
	}
	if !strings.Contains(out, "○ pc-2: root B") {
		t.Errorf("pc-2 should be a root:\n%s", out)
	}
	// pc-3 should be child of pc-1.
	if !strings.Contains(out, "pc-3: child A") {
		t.Errorf("pc-3 should appear:\n%s", out)
	}
}

func TestGraphTreeInProgressIcon(t *testing.T) {
	store := beads.NewMemStore()
	b, _ := store.Create(beads.Bead{Title: "working"}) // pc-1
	_ = store.Update(b.ID, beads.UpdateOpts{Status: strPtr("in_progress")})

	var stdout, stderr bytes.Buffer
	code := doGraph(graphStoresOver(store, nil), []string{"pc-1"}, graphOpts{Tree: true}, &stdout, &stderr)
	if code != 0 {
		t.Fatalf("doGraph tree = %d, want 0; stderr: %s", code, stderr.String())
	}
	if !strings.Contains(stdout.String(), "▶ pc-1: working") {
		t.Errorf("in_progress bead should show ▶:\n%s", stdout.String())
	}
}

func strPtr(s string) *string { return &s }

func TestGraphNonBlockingDepIgnored(t *testing.T) {
	store := beads.NewMemStore()
	_, _ = store.Create(beads.Bead{Title: "task A"}) // pc-1
	_, _ = store.Create(beads.Bead{Title: "task B"}) // pc-2

	// "tracks" is non-blocking — pc-2 should still be ready.
	_ = store.DepAdd("pc-2", "pc-1", "tracks")

	var stdout, stderr bytes.Buffer
	code := doGraph(graphStoresOver(store, nil), []string{"pc-1", "pc-2"}, graphOpts{}, &stdout, &stderr)
	if code != 0 {
		t.Fatalf("doGraph = %d, want 0; stderr: %s", code, stderr.String())
	}
	out := stdout.String()

	// Both should be ready — "tracks" doesn't block.
	if !strings.Contains(out, "2 ready") {
		t.Errorf("non-blocking dep should not affect readiness:\n%s", out)
	}
	// No beads should show "blocked" in the READY column.
	for _, line := range strings.Split(out, "\n") {
		if strings.Contains(line, "pc-2") && strings.Contains(line, "blocked") {
			t.Errorf("pc-2 should not be blocked by non-blocking dep:\n%s", out)
		}
	}
}

func writeGraphFileStoreFixture(t *testing.T, scopeRoot string, items ...beads.Bead) {
	t.Helper()
	if err := os.MkdirAll(filepath.Join(scopeRoot, ".pc"), 0o755); err != nil {
		t.Fatal(err)
	}
	payload, err := json.Marshal(map[string]any{
		"seq":   len(items),
		"beads": items,
	})
	if err != nil {
		t.Fatalf("marshal file store payload: %v", err)
	}
	if err := os.WriteFile(filepath.Join(scopeRoot, ".pc", "beads.json"), payload, 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestOpenRigAwareStoreUsesProviderAwareRigStore(t *testing.T) {
	resetFlags(t)
	t.Setenv("PC_BEADS", "file")

	cityDir := setupCity(t, "graph-city")
	rigDir := filepath.Join(t.TempDir(), "frontend")
	if err := os.MkdirAll(rigDir, 0o755); err != nil {
		t.Fatal(err)
	}
	toml := "[workspace]\nname = \"graph-city\"\n\n[[agent]]\nname = \"mayor\"\n\n[[rigs]]\nname = \"frontend\"\nprefix = \"fe\"\npath = \"" + rigDir + "\"\n"
	writeRigAnywhereCityToml(t, cityDir, toml)
	if err := ensureScopedFileStoreLayout(cityDir); err != nil {
		t.Fatalf("ensureScopedFileStoreLayout: %v", err)
	}
	writeGraphFileStoreFixture(t, cityDir, beads.Bead{ID: "pc-1", Title: "city bead", Status: "open", Type: "task"})
	writeGraphFileStoreFixture(t, rigDir, beads.Bead{ID: "fe-1", Title: "rig bead", Status: "open", Type: "task"})

	setCwd(t, cityDir)
	t.Setenv("PC_CITY_PATH", cityDir)
	var stderr bytes.Buffer
	store, code := openRigAwareStore([]string{"fe-1"}, &stderr)
	if code != 0 {
		t.Fatalf("openRigAwareStore() = %d, stderr = %s", code, stderr.String())
	}
	bead, err := store.Get("fe-1")
	if err != nil {
		t.Fatalf("store.Get(fe-1): %v", err)
	}
	if bead.Title != "rig bead" {
		t.Fatalf("rig bead title = %q, want %q", bead.Title, "rig bead")
	}
}

func TestOpenRigAwareStoreLegacyFileCityUsesSharedCityStore(t *testing.T) {
	resetFlags(t)
	t.Setenv("PC_BEADS", "file")

	cityDir := setupCity(t, "graph-city")
	rigDir := filepath.Join(t.TempDir(), "frontend")
	if err := os.MkdirAll(rigDir, 0o755); err != nil {
		t.Fatal(err)
	}
	toml := "[workspace]\nname = \"graph-city\"\n\n[[agent]]\nname = \"mayor\"\n\n[[rigs]]\nname = \"frontend\"\nprefix = \"fe\"\npath = \"" + rigDir + "\"\n"
	if err := os.WriteFile(filepath.Join(cityDir, "city.toml"), []byte(toml), 0o644); err != nil {
		t.Fatal(err)
	}
	writeGraphFileStoreFixture(t, cityDir, beads.Bead{ID: "fe-1", Title: "legacy shared bead", Status: "open", Type: "task"})

	setCwd(t, cityDir)
	t.Setenv("PC_CITY_PATH", cityDir)
	var stderr bytes.Buffer
	store, code := openRigAwareStore([]string{"fe-1"}, &stderr)
	if code != 0 {
		t.Fatalf("openRigAwareStore() = %d, stderr = %s", code, stderr.String())
	}
	bead, err := store.Get("fe-1")
	if err != nil {
		t.Fatalf("store.Get(fe-1): %v", err)
	}
	if bead.Title != "legacy shared bead" {
		t.Fatalf("legacy shared bead title = %q, want %q", bead.Title, "legacy shared bead")
	}
	if _, err := os.Stat(filepath.Join(rigDir, ".pc")); !os.IsNotExist(err) {
		t.Fatalf("legacy rig open should not create rig .pc state, stat err = %v", err)
	}
}

// TestGraphResolvesRelocatedIDs pins that `pc graph` on a migrated city can graph
// a bead that lives in the infrastructure binding.
func TestGraphResolvesRelocatedIDs(t *testing.T) {
	work := beads.NewMemStore()
	binding := &beads.MemStore{IDPrefix: "gcg"}

	root, err := binding.Create(beads.Bead{Title: "Formula: ship-it", Type: "molecule"})
	if err != nil {
		t.Fatalf("Create molecule root in the binding: %v", err)
	}
	step, err := binding.Create(beads.Bead{Title: "Step 1: implement", Type: "step", ParentID: root.ID})
	if err != nil {
		t.Fatalf("Create step in the binding: %v", err)
	}
	if err := binding.DepAdd(step.ID, root.ID, "blocks"); err != nil {
		t.Fatalf("DepAdd: %v", err)
	}

	var stdout, stderr bytes.Buffer
	code := doGraph(graphStoresOver(work, binding), []string{root.ID, step.ID}, graphOpts{}, &stdout, &stderr)
	if code != 0 {
		t.Fatalf("doGraph = %d, want 0; stderr: %s", code, stderr.String())
	}
	out := stdout.String()
	if !strings.Contains(out, "Formula: ship-it") || !strings.Contains(out, "Step 1: implement") {
		t.Errorf("graph of relocated beads did not render them; got:\n%s", out)
	}
	if !graphRowShows(out, step.ID, root.ID) {
		t.Errorf("row for %s should show %s as its blocker; got:\n%s", step.ID, root.ID, out)
	}
}

// TestGraphExpandsConvoyWithRelocatedMembers pins the failure that looks like an
// answer: unresolved members still list, so the assertion is on the EDGES.
func TestGraphExpandsConvoyWithRelocatedMembers(t *testing.T) {
	work := beads.NewMemStore()
	binding := &beads.MemStore{IDPrefix: "gcg"}

	convoy, err := work.Create(beads.Bead{Title: "convoy: release", Type: "convoy"})
	if err != nil {
		t.Fatalf("Create convoy in work: %v", err)
	}
	first, err := binding.Create(beads.Bead{Title: "Step 1: implement", Type: "step"})
	if err != nil {
		t.Fatalf("Create first step: %v", err)
	}
	second, err := binding.Create(beads.Bead{Title: "Step 2: verify", Type: "step"})
	if err != nil {
		t.Fatalf("Create second step: %v", err)
	}
	for _, member := range []string{first.ID, second.ID} {
		if err := work.DepAdd(convoy.ID, member, convoycore.TrackingDepType); err != nil {
			t.Fatalf("DepAdd tracks %s: %v", member, err)
		}
	}
	// The members' own edge lives in the binding alongside them.
	if err := binding.DepAdd(second.ID, first.ID, "blocks"); err != nil {
		t.Fatalf("DepAdd blocks: %v", err)
	}

	var stdout, stderr bytes.Buffer
	code := doGraph(graphStoresOver(work, binding), []string{convoy.ID}, graphOpts{}, &stdout, &stderr)
	if code != 0 {
		t.Fatalf("doGraph = %d, want 0; stderr: %s", code, stderr.String())
	}
	out := stdout.String()
	if !strings.Contains(out, "Step 2: verify") {
		t.Errorf("convoy member rendered as an unresolved placeholder (no title); got:\n%s", out)
	}
	if !graphRowShows(out, second.ID, first.ID) {
		t.Errorf("row for %s should show %s as its blocker; the members' edges were read from the work store, which does not hold them, so the graph printed no edges at all:\n%s", second.ID, first.ID, out)
	}
}

// graphRowShows reports whether the table row for id names want in its
// BLOCKED BY column, so the assertion is about the edge and not the id.
func graphRowShows(out, id, want string) bool {
	for _, line := range strings.Split(out, "\n") {
		if !strings.HasPrefix(strings.TrimSpace(line), id+" ") {
			continue
		}
		return strings.Contains(line, want)
	}
	return false
}
