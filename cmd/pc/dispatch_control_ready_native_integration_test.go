//go:build integration

package main

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/honki12345/plasma-city/internal/beadmeta"
	"github.com/honki12345/plasma-city/internal/beads"
	"github.com/honki12345/plasma-city/internal/config"
)

// TestControlReadyNativeSnapshotMatchesBdOnARealLedger runs the control-ready
// snapshot against a real bd + Dolt city and checks the native read against the
// bd read it replaces:
//
//   - the same ledger: the factory selects the native store for the scope, and
//     a bead written by the bd CLI is visible to it;
//   - the same answer: the control-dispatcher queue drawn from a native-primed
//     snapshot equals the queue from a bd-primed snapshot and from the batched
//     `bd ready` fallback, over assigned, routed, held, epic, blocked,
//     parent-child-blocked and ephemeral beads;
//   - read-after-write: a bd CLI close/create is in the next scan once the
//     drain loop's invalidation drops the snapshot;
//   - bd processes: a warm native prime spawns none.
//
// It logs the measured prime latency and bd process count of both paths.
func TestControlReadyNativeSnapshotMatchesBdOnARealLedger(t *testing.T) {
	for _, entry := range gcBeadsBdTestHomeEnv(t) {
		key, value, _ := strings.Cut(entry, "=")
		t.Setenv(key, value)
	}
	cityPath, _ := setupManagedBdWaitTestCity(t)
	bdPath := waitTestRealBDPath(t)
	target := config.ControlDispatcherAgentName

	// Count every bd process the code under test starts.
	shimDir := t.TempDir()
	bdLog := filepath.Join(shimDir, "bd.log")
	shim := fmt.Sprintf("#!/bin/sh\nprintf '%%s\\n' \"$*\" >> %q\nexec %q \"$@\"\n", bdLog, bdPath)
	if err := os.WriteFile(filepath.Join(shimDir, "bd"), []byte(shim), 0o755); err != nil {
		t.Fatalf("write bd shim: %v", err)
	}
	t.Setenv("PATH", shimDir+string(os.PathListSeparator)+os.Getenv("PATH"))
	bdCount := func() int {
		data, err := os.ReadFile(bdLog)
		if err != nil {
			return 0
		}
		return strings.Count(string(data), "\n")
	}

	create := func(args ...string) string {
		return parseCreatedBeadID(t, runRawBDFromDir(t, bdPath, cityPath, append([]string{"create", "--json"}, args...)...))
	}
	routedMeta := fmt.Sprintf(`{"%s":"%s"}`, beadmeta.RoutedToMetadataKey, target)
	assigned := create("assigned ready", "-t", "task", "--assignee", target)
	routed := create("routed ready", "-t", "task", "--metadata", routedMeta)
	held := create("routed held", "-t", "task", "--metadata", routedMeta, "--labels", "hold:mayor")
	epic := create("assigned epic", "-t", "epic", "--assignee", target)
	blocker := create("blocker", "-t", "task")
	blocked := create("blocked", "-t", "task", "--assignee", target, "--deps", blocker)
	parent := create("blocked parent", "-t", "task", "--deps", blocker)
	child := create("child of blocked parent", "-t", "task", "--assignee", target)
	runRawBDFromDir(t, bdPath, cityPath, "dep", "add", child, parent, "--type", "parent-child")
	wisp := create("ephemeral control", "-t", "task", "--assignee", target, "--ephemeral")
	t.Logf("seeded: assigned=%s routed=%s held=%s epic=%s blocker=%s blocked=%s parent=%s child=%s wisp=%s",
		assigned, routed, held, epic, blocker, blocked, parent, child, wisp)

	cfg, err := loadCityConfig(cityPath, os.Stderr)
	if err != nil {
		t.Fatalf("load city config: %v", err)
	}
	query := workflowServeControlReadyQuery(config.Agent{Name: config.ControlDispatcherAgentName})
	parsed, ok := parseControlReadyQuery(query)
	if !ok {
		t.Fatal("parseControlReadyQuery rejected the generated query")
	}
	envList := mergeRuntimeEnv(os.Environ(), nil)
	ids := func(items []beads.Bead) []string {
		out := make([]string, 0, len(items))
		for _, b := range items {
			out = append(out, b.ID)
		}
		return out
	}
	sorted := func(in []string) []string {
		out := append([]string(nil), in...)
		sort.Strings(out)
		return out
	}

	// Ground truth: the batched `bd ready` the fallback runs.
	truth, err := controlReadyScopeShellReady(cityPath, nil, false)
	if err != nil {
		t.Fatalf("bd ready fallback: %v", err)
	}
	wantQueue := ids(evaluateControlReady(truth, parsed, envList))

	primeQueue := func(store beads.Store) ([]string, time.Duration) {
		t.Helper()
		start := time.Now()
		cs := beads.NewCachingStore(store, nil)
		if err := cs.PrimeActive(); err != nil {
			t.Fatalf("prime: %v", err)
		}
		ready, ok := cs.CachedReady()
		if !ok {
			t.Fatal("CachedReady declined on a freshly primed snapshot")
		}
		return ids(evaluateControlReady(ready, parsed, envList)), time.Since(start)
	}

	// bd path, exactly as controlReadyCacheSources opened it before.
	const rounds = 5
	var bdDur time.Duration
	var bdQueue []string
	before := bdCount()
	for i := 0; i < rounds; i++ {
		start := time.Now()
		bdStore, err := openControlStoreAtForCity(cityPath, cityPath, cfg)
		if err != nil {
			t.Fatalf("open bd control store: %v", err)
		}
		bdQueue, _ = primeQueue(bdStore)
		if err := closeBeadStoreHandle(bdStore); err != nil {
			t.Fatalf("close bd control store: %v", err)
		}
		bdDur += time.Since(start)
	}
	bdProcs := bdCount() - before

	// Native path: cold open (factory + preflight) once, then warm primes.
	before = bdCount()
	coldStart := time.Now()
	nativeStore, native, err := openControlReadyNativeStore(cityPath, cityPath, cfg)
	if err != nil || !native {
		t.Fatalf("factory did not select the native store for a managed scope: native=%v err=%v", native, err)
	}
	t.Cleanup(func() { _ = closeBeadStoreHandle(nativeStore) })
	coldDur := time.Since(coldStart)
	coldProcs := bdCount() - before

	before = bdCount()
	var nativeDur time.Duration
	var nativeQueue []string
	for i := 0; i < rounds; i++ {
		var d time.Duration
		nativeQueue, d = primeQueue(nativeStore)
		nativeDur += d
	}
	nativeProcs := bdCount() - before

	t.Logf("want(bd ready)=%v", sorted(wantQueue))
	t.Logf("bd snapshot   =%v", sorted(bdQueue))
	t.Logf("native snapshot=%v", sorted(nativeQueue))
	t.Logf("measured: bd prime avg=%s bd_procs/prime=%.1f | native warm prime avg=%s bd_procs/prime=%.1f | native cold open=%s bd_procs=%d",
		bdDur/rounds, float64(bdProcs)/rounds, nativeDur/rounds, float64(nativeProcs)/rounds, coldDur, coldProcs)

	if !stringSlicesEqual(sorted(nativeQueue), sorted(bdQueue)) || !stringSlicesEqual(sorted(nativeQueue), sorted(wantQueue)) {
		t.Fatalf("queues differ: native=%v bd=%v bd-ready=%v", nativeQueue, bdQueue, wantQueue)
	}
	for _, id := range []string{assigned, routed} {
		if !containsString(nativeQueue, id) {
			t.Fatalf("native queue %v is missing ready bead %s", nativeQueue, id)
		}
	}
	for _, id := range []string{held, epic, blocked, child} {
		if containsString(nativeQueue, id) {
			t.Fatalf("native queue %v offers %s, which bd does not consider control-ready", nativeQueue, id)
		}
	}
	if nativeProcs != 0 {
		t.Fatalf("warm native primes spawned %d bd processes, want 0", nativeProcs)
	}

	// The production path end to end: registry-owned native store, then a bd
	// CLI write that the next scan must see once the snapshot is invalidated.
	t.Cleanup(func() {
		controlReadyNativeRegistry.mu.Lock()
		for scope, entry := range controlReadyNativeRegistry.byScope {
			controlReadyNativeReleaseLocked(scope, entry)
		}
		controlReadyNativeRegistry.mu.Unlock()
		invalidateControlReadyCache(cityPath)
	})
	scan := func() []string {
		t.Helper()
		queue, handled, err := tryControlReadyFromCacheOrFallback(query, cityPath, nil)
		if err != nil || !handled {
			t.Fatalf("scan: handled=%v err=%v", handled, err)
		}
		return queueIDs(queue)
	}
	first := scan()
	if !stringSlicesEqual(sorted(first), sorted(wantQueue)) {
		t.Fatalf("production scan = %v, want %v", first, wantQueue)
	}
	before = bdCount()
	runRawBDFromDir(t, bdPath, cityPath, "close", "--json", blocker)
	fresh := create("created after the snapshot", "-t", "task", "--assignee", target)
	writeProcs := bdCount() - before
	invalidateControlReadyCache(cityPath)
	before = bdCount()
	afterWrite := scan()
	scanProcs := bdCount() - before
	for _, id := range []string{blocked, child, fresh} {
		if !containsString(afterWrite, id) {
			t.Fatalf("scan after bd writes = %v, missing %s (blocker closed / bead created by the bd CLI)", afterWrite, id)
		}
	}
	if scanProcs != 0 {
		t.Fatalf("re-scan after invalidation spawned %d bd processes, want 0", scanProcs)
	}
	t.Logf("read-after-write: bd CLI writes=%d procs, native re-scan=%d procs, queue=%v", writeProcs, scanProcs, sorted(afterWrite))
}
