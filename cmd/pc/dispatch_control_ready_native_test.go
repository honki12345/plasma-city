package main

import (
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/honki12345/plasma-city/internal/beads"
	"github.com/honki12345/plasma-city/internal/config"
)

const controlReadyNativeTestTarget = config.ControlDispatcherAgentName

// controlReadyNativeTestCity is a bd-provider city whose bd is a logging stub:
// every bd invocation lands in bdLog, `list`/`query`/`sql` answer an empty set
// and the batched fallback ready scan answers fallbackJSON.
type controlReadyNativeTestCity struct {
	dir   string
	bdLog string
}

func newControlReadyNativeTestCity(t *testing.T, fallbackJSON string) controlReadyNativeTestCity {
	t.Helper()
	configureIsolatedRuntimeEnv(t)
	cityDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(cityDir, "city.toml"), []byte("[workspace]\nname = \"test-city\"\n"), 0o644); err != nil {
		t.Fatalf("write city.toml: %v", err)
	}
	binDir := t.TempDir()
	logPath := filepath.Join(binDir, "bd.log")
	if fallbackJSON == "" {
		fallbackJSON = "[]"
	}
	script := fmt.Sprintf(`#!/bin/sh
printf '%%s\n' "$*" >> %q
case "$*" in
  "--readonly --sandbox ready --json --exclude-type=epic --limit=%d")
    printf '%%s' %q
    ;;
  *)
    printf '[]'
    ;;
esac
`, logPath, controlReadyFallbackLimit, fallbackJSON)
	if err := os.WriteFile(filepath.Join(binDir, "bd"), []byte(script), 0o755); err != nil {
		t.Fatalf("write fake bd: %v", err)
	}
	t.Setenv("PATH", binDir+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("PC_BEADS", "bd")
	return controlReadyNativeTestCity{dir: cityDir, bdLog: logPath}
}

// bdCalls returns the logged bd invocations whose arguments contain substr.
func (c controlReadyNativeTestCity) bdCalls(t *testing.T, substr string) []string {
	t.Helper()
	data, err := os.ReadFile(c.bdLog)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		t.Fatalf("read bd log: %v", err)
	}
	var out []string
	for _, line := range strings.Split(strings.TrimSpace(string(data)), "\n") {
		if line != "" && strings.Contains(line, substr) {
			out = append(out, line)
		}
	}
	return out
}

func (c controlReadyNativeTestCity) query() string {
	return workflowServeControlReadyQuery(config.Agent{Name: config.ControlDispatcherAgentName})
}

// controlReadyNativeOpens counts native opens through the seam.
type controlReadyNativeOpens struct {
	mu    sync.Mutex
	count int
}

func (o *controlReadyNativeOpens) inc() {
	o.mu.Lock()
	o.count++
	o.mu.Unlock()
}

func (o *controlReadyNativeOpens) get() int {
	o.mu.Lock()
	defer o.mu.Unlock()
	return o.count
}

// installControlReadyNativeOpenFn swaps the native open seam for a test and, on
// cleanup, restores it and releases every registry entry so no handle or
// verdict leaks into another test.
func installControlReadyNativeOpenFn(t *testing.T, fn func(dir, cityPath string, cfg *config.City) (beads.Store, bool, error)) *controlReadyNativeOpens {
	t.Helper()
	opens := &controlReadyNativeOpens{}
	prev := controlReadyNativeOpenFn
	controlReadyNativeOpenFn = func(dir, cityPath string, cfg *config.City) (beads.Store, bool, error) {
		opens.inc()
		return fn(dir, cityPath, cfg)
	}
	t.Cleanup(func() {
		controlReadyNativeOpenFn = prev
		controlReadyNativeRegistry.mu.Lock()
		for scope, entry := range controlReadyNativeRegistry.byScope {
			controlReadyNativeReleaseLocked(scope, entry)
		}
		controlReadyNativeRegistry.mu.Unlock()
		controlReadyCacheRegistry.mu.Lock()
		controlReadyCacheRegistry.byDir = make(map[string]*controlReadyCacheEntry)
		controlReadyCacheRegistry.mu.Unlock()
	})
	return opens
}

func queueIDs(queue []hookBead) []string {
	ids := make([]string, 0, len(queue))
	for _, b := range queue {
		ids = append(ids, b.ID)
	}
	return ids
}

// The native snapshot answers the control-ready scan with no bd process at all,
// opens the scope once, and keeps the handle open across primes.
func TestControlReadyNativeSnapshotPrimesWithoutBdProcesses(t *testing.T) {
	city := newControlReadyNativeTestCity(t, "")
	native := newCloseCountingStore(t, false)
	ready, err := native.Create(beads.Bead{Type: "task", Assignee: controlReadyNativeTestTarget})
	if err != nil {
		t.Fatalf("seed ready bead: %v", err)
	}
	opens := installControlReadyNativeOpenFn(t, func(_, _ string, _ *config.City) (beads.Store, bool, error) {
		return native, true, nil
	})

	const primes = 3
	for i := 0; i < primes; i++ {
		queue, handled, err := tryControlReadyFromCacheOrFallback(city.query(), city.dir, nil)
		if err != nil || !handled {
			t.Fatalf("prime %d: handled=%v err=%v", i, handled, err)
		}
		if got := queueIDs(queue); len(got) != 1 || got[0] != ready.ID {
			t.Fatalf("prime %d: queue = %v, want [%s]", i, got, ready.ID)
		}
		forceControlReadyCacheStale(t, city.dir)
	}
	if calls := city.bdCalls(t, ""); len(calls) != 0 {
		t.Fatalf("bd invocations = %d, want 0 on the native snapshot path:\n%s", len(calls), strings.Join(calls, "\n"))
	}
	if got := opens.get(); got != 1 {
		t.Fatalf("native opens = %d, want 1 (the verdict is reused within controlReadyNativeRevalidate)", got)
	}
	if got := native.closes(); got != 0 {
		t.Fatalf("native store closed %d times, want 0: it is registry-owned and reused across primes", got)
	}
}

// When the factory does not select the native store the prime keeps the bd
// control store exactly as before, and the negative verdict is reused so the
// factory's preflight is not paid on every prime.
func TestControlReadyNativeSnapshotKeepsBdPathWhenFactoryDeclinesNative(t *testing.T) {
	city := newControlReadyNativeTestCity(t, "")
	opens := installControlReadyNativeOpenFn(t, func(_, _ string, _ *config.City) (beads.Store, bool, error) {
		return nil, false, nil
	})

	const primes = 3
	for i := 0; i < primes; i++ {
		if _, handled, err := tryControlReadyFromCacheOrFallback(city.query(), city.dir, nil); err != nil || !handled {
			t.Fatalf("prime %d: handled=%v err=%v", i, handled, err)
		}
		forceControlReadyCacheStale(t, city.dir)
	}
	if got := opens.get(); got != 1 {
		t.Fatalf("native opens = %d, want 1 (negative verdict reused)", got)
	}
	if lists := city.bdCalls(t, "list"); len(lists) < primes {
		t.Fatalf("bd list calls = %d, want >= %d: the bd snapshot path must stay in use", len(lists), primes)
	}
}

// An open error is not fatal: the prime keeps the bd path.
func TestControlReadyNativeSnapshotKeepsBdPathWhenNativeOpenFails(t *testing.T) {
	city := newControlReadyNativeTestCity(t, "")
	installControlReadyNativeOpenFn(t, func(_, _ string, _ *config.City) (beads.Store, bool, error) {
		return nil, false, errors.New("dolt unreachable")
	})
	if _, handled, err := tryControlReadyFromCacheOrFallback(city.query(), city.dir, nil); err != nil || !handled {
		t.Fatalf("handled=%v err=%v", handled, err)
	}
	if lists := city.bdCalls(t, "list"); len(lists) == 0 {
		t.Fatal("bd list calls = 0, want the bd snapshot path after a failed native open")
	}
}

// A native prime that fails answers through the existing batched bd fallback
// in the same call, closes the broken handle, and re-opens on the next prime.
func TestControlReadyNativeSnapshotFallsBackWhenNativePrimeFails(t *testing.T) {
	city := newControlReadyNativeTestCity(t, `[{"id":"ga-fallback","assignee":"`+controlReadyNativeTestTarget+`"}]`)
	var minted []*primeFailingStore
	opens := installControlReadyNativeOpenFn(t, func(_, _ string, _ *config.City) (beads.Store, bool, error) {
		s := &primeFailingStore{closeCountingStore: newCloseCountingStore(t, false)}
		minted = append(minted, s)
		return s, true, nil
	})

	for i := 0; i < 2; i++ {
		queue, handled, err := tryControlReadyFromCacheOrFallback(city.query(), city.dir, nil)
		if err != nil || !handled {
			t.Fatalf("call %d: handled=%v err=%v", i, handled, err)
		}
		if got := queueIDs(queue); len(got) != 1 || got[0] != "ga-fallback" {
			t.Fatalf("call %d: queue = %v, want the bd fallback answer", i, got)
		}
	}
	if got := opens.get(); got != 2 {
		t.Fatalf("native opens = %d, want 2 (a failed prime drops the verdict)", got)
	}
	for i, s := range minted {
		if s.closes() != 1 {
			t.Fatalf("failed native store %d closed %d times, want 1", i, s.closes())
		}
	}
	if ready := city.bdCalls(t, "--readonly --sandbox ready"); len(ready) != 2 {
		t.Fatalf("bd fallback ready calls = %d, want 2 (one per failed prime)", len(ready))
	}
}

// A scope whose native store stood down in this process drops the handle and
// reads through bd until a later revalidation finds it eligible again.
func TestControlReadyNativeSnapshotDropsStoodDownScope(t *testing.T) {
	city := newControlReadyNativeTestCity(t, "")
	native := newCloseCountingStore(t, true)
	opens := installControlReadyNativeOpenFn(t, func(_, _ string, _ *config.City) (beads.Store, bool, error) {
		return native, true, nil
	})
	if _, _, err := tryControlReadyFromCacheOrFallback(city.query(), city.dir, nil); err != nil {
		t.Fatalf("first prime: %v", err)
	}
	forceControlReadyCacheStale(t, city.dir)

	beads.StandDownNativeScope(resolveStoreScopeRoot(city.dir, city.dir), beads.BeadsGateSchemaSkew, "test stand-down")
	if _, _, err := tryControlReadyFromCacheOrFallback(city.query(), city.dir, nil); err != nil {
		t.Fatalf("prime after stand-down: %v", err)
	}
	if got := native.closes(); got != 1 {
		t.Fatalf("stood-down native store closed %d times, want 1", got)
	}
	if got := opens.get(); got != 1 {
		t.Fatalf("native opens = %d, want 1: a stood-down scope must not be re-opened", got)
	}
	if lists := city.bdCalls(t, "list"); len(lists) == 0 {
		t.Fatal("bd list calls = 0, want the bd snapshot path for a stood-down scope")
	}
}

// The verdict is re-checked through the factory once it is older than
// controlReadyNativeRevalidate, and the replaced handle is closed.
func TestControlReadyNativeSnapshotRevalidatesThroughFactory(t *testing.T) {
	city := newControlReadyNativeTestCity(t, "")
	var minted []*closeCountingStore
	opens := installControlReadyNativeOpenFn(t, func(_, _ string, _ *config.City) (beads.Store, bool, error) {
		s := newCloseCountingStore(t, true)
		minted = append(minted, s)
		return s, true, nil
	})
	if _, _, err := tryControlReadyFromCacheOrFallback(city.query(), city.dir, nil); err != nil {
		t.Fatalf("first prime: %v", err)
	}
	scope := resolveStoreScopeRoot(city.dir, city.dir)
	controlReadyNativeRegistry.mu.Lock()
	controlReadyNativeRegistry.byScope[scope].checkedAt = time.Now().Add(-2 * controlReadyNativeRevalidate)
	controlReadyNativeRegistry.mu.Unlock()
	forceControlReadyCacheStale(t, city.dir)

	if _, _, err := tryControlReadyFromCacheOrFallback(city.query(), city.dir, nil); err != nil {
		t.Fatalf("second prime: %v", err)
	}
	if got := opens.get(); got != 2 {
		t.Fatalf("native opens = %d, want 2 after the verdict aged out", got)
	}
	if minted[0].closes() != 1 || minted[1].closes() != 0 {
		t.Fatalf("closes = [%d %d], want [1 0]: the replaced handle closes, the new one stays open", minted[0].closes(), minted[1].closes())
	}
}

// File and exec providers never reach the native factory open.
func TestControlReadyNativeSnapshotSkipsFileProvider(t *testing.T) {
	cityDir, store := setUpControlReadyFileStoreCity(t)
	opens := installControlReadyNativeOpenFn(t, func(_, _ string, _ *config.City) (beads.Store, bool, error) {
		t.Fatal("native open attempted for a file-provider scope")
		return nil, false, nil
	})
	ready, err := store.Create(beads.Bead{Type: "task", Assignee: controlReadyNativeTestTarget})
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	queue, _, err := tryControlReadyFromCacheOrFallback(workflowServeControlReadyQuery(config.Agent{Name: config.ControlDispatcherAgentName}), cityDir, nil)
	if err != nil {
		t.Fatalf("tryControlReadyFromCacheOrFallback: %v", err)
	}
	if got := queueIDs(queue); len(got) != 1 || got[0] != ready.ID {
		t.Fatalf("queue = %v, want [%s]", got, ready.ID)
	}
	if opens.get() != 0 {
		t.Fatalf("native opens = %d, want 0", opens.get())
	}
}

// TestDrainWorkflowServeWorkRereadsLedgerAfterProcessing pins the read-after-
// write contract of the drain loop: once a cycle processed a control bead, the
// next scan reads the ledger again. Each bead is dispatched exactly once (no
// re-offer of the bead just closed from a stale snapshot) and the bead that
// dispatch made ready is found in the same drain (no miss).
func TestDrainWorkflowServeWorkRereadsLedgerAfterProcessing(t *testing.T) {
	dir := t.TempDir()
	mem := beads.NewMemStore()
	first, err := mem.Create(beads.Bead{Type: "task", Assignee: controlReadyNativeTestTarget})
	if err != nil {
		t.Fatalf("seed: %v", err)
	}
	installControlReadyCacheSourcesFn(t, dir, func(_, _ string, _ *config.City) ([]beads.Store, []beads.Store, error) {
		return []beads.Store{mem}, nil, nil
	})

	var mu sync.Mutex
	served := map[string]int{}
	var unblocked string
	prevServe := controlDispatcherServe
	controlDispatcherServe = func(_, _ string, beadID string, _, _ io.Writer) error {
		mu.Lock()
		served[beadID]++
		mu.Unlock()
		b, err := mem.Get(beadID)
		if err != nil {
			return err
		}
		if b.Status == "closed" {
			return nil // ProcessControl's bead_not_open no-op
		}
		if err := mem.Close(beadID); err != nil {
			return err
		}
		if beadID == first.ID {
			next, err := mem.Create(beads.Bead{Type: "task", Assignee: controlReadyNativeTestTarget})
			if err != nil {
				return err
			}
			unblocked = next.ID
		}
		return nil
	}
	t.Cleanup(func() { controlDispatcherServe = prevServe })

	agent := config.Agent{Name: config.ControlDispatcherAgentName}
	result, err := drainWorkflowServeWork(agent, dir, dir, workflowServeControlReadyQuery(agent), nil, nil, os.Stderr)
	if err != nil {
		t.Fatalf("drainWorkflowServeWork: %v", err)
	}
	if !result.processedAny {
		t.Fatal("processedAny = false, want true")
	}
	if unblocked == "" {
		t.Fatal("the first dispatch did not run")
	}
	mu.Lock()
	defer mu.Unlock()
	if served[first.ID] != 1 {
		t.Fatalf("bead %s dispatched %d times, want exactly 1 (a stale snapshot re-offers it)", first.ID, served[first.ID])
	}
	if served[unblocked] != 1 {
		t.Fatalf("bead %s dispatched %d times, want exactly 1 in the same drain", unblocked, served[unblocked])
	}
}
