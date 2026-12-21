package main

import (
	"log"
	"strings"
	"sync"
	"time"

	"github.com/honki12345/plasma-city/internal/beads"
	"github.com/honki12345/plasma-city/internal/config"
	"github.com/honki12345/plasma-city/internal/rollout/gate"
)

// This file moves ONE read onto the native store: the control-ready snapshot
// controlReadyCachesFor primes for the control dispatcher's ready scan. On a bd
// scope that prime is `bd list --status=open`, `bd list --status=in_progress`,
// the matching ephemeral `bd query` pair and a `bd sql` is_blocked projection —
// five or six bd processes every controlReadyCacheTTL while the city is busy.
// The native store answers the same scan in-process over the connection pc
// already holds to the scope's Dolt server, and its CachingStore projection is
// built to equal bd's own readiness verdict (see
// NativeDoltStore.enrichReadyProjectionForCache).
//
// Nothing else moves. Control-bead dispatch, every write, the fallback scan and
// the relocated graph binding legs stay exactly where they were; the native
// store opened here is only ever a passive CachingStore's backing for
// PrimeActive.
//
// The store is chosen by the same factory and preflight every other pc open
// goes through (bd series, schema compatibility, project identity, bd hooks,
// stand-down), so it reads the same ledger the bd control store writes. When
// that factory does not select the native store — a proxied scope, a degraded
// preflight, a file or exec provider — the prime keeps its bd store, unchanged.

// controlReadyNativeRevalidate bounds how long a native-eligibility verdict,
// positive or negative, is reused before the scope is re-opened through the
// factory. The re-open re-runs preflight, so a bd upgrade or a schema move
// reaches this long-lived process within this window; reusing the verdict in
// between is what keeps preflight's own `bd version`/`bd context` probes off
// the hot path.
const controlReadyNativeRevalidate = time.Minute

// controlReadyNativeEntry is one scope's cached verdict. store is nil when the
// factory did not select the native store at checkedAt.
type controlReadyNativeEntry struct {
	store     beads.Store
	checkedAt time.Time
}

var controlReadyNativeRegistry = struct {
	mu      sync.Mutex
	byScope map[string]*controlReadyNativeEntry
}{byScope: make(map[string]*controlReadyNativeEntry)}

// controlReadyNativeOpenFn is the test seam for openControlReadyNativeStore.
var controlReadyNativeOpenFn = openControlReadyNativeStore

// openControlReadyNativeStore opens dir's scope through the standard store
// factory and keeps the result only when the factory selected the native
// store. Any other selection is closed and reported as not native.
func openControlReadyNativeStore(dir, cityPath string, cfg *config.City) (beads.Store, bool, error) {
	result, err := openStoreResultAtForCityWithConfig(dir, cityPath, cfg, gate.ModeUnset, false, false, false)
	if err != nil {
		return nil, false, err
	}
	// The factory result carries pc's bead-policy wrapper. The snapshot is
	// primed from the unwrapped store, as the controller's own cache is
	// (wrapWithCachingStore): the wrapper hides the native store's
	// ready-projection capability, and a CachingStore that cannot see it
	// silently falls back to direct-edge readiness, which offers the child of
	// a blocked parent that bd holds back. The bd control store this replaces
	// is unwrapped too, and PrimeActive already reads both tiers, so the
	// wrapper's read-tier expansion has nothing to add.
	base, _, _ := unwrapBeadPolicyStore(result.Store)
	if _, native := base.(*beads.NativeDoltStore); !native || result.Diagnostic.Store != beads.BeadsStoreNameNativeDoltStore {
		if err := closeBeadStoreHandle(result.Store); err != nil {
			log.Printf("control-ready native: closing non-native store for %s: %v", dir, err)
		}
		return nil, false, nil
	}
	return base, true, nil
}

// controlReadyNativeSnapshotStore returns the native store to prime dir's
// control-ready snapshot from, or ok=false when the snapshot must keep using
// the bd control store.
//
// The returned store is owned by this registry, not by the caller: it stays
// open across primes and is closed only when its verdict is replaced. A
// CachingStore primed from it serves CachedReady from memory and never touches
// the backing again, so replacing the store cannot strand a snapshot.
func controlReadyNativeSnapshotStore(dir, cityPath string, cfg *config.City) (beads.Store, bool) {
	scope := resolveStoreScopeRoot(cityPath, dir)
	controlReadyNativeRegistry.mu.Lock()
	defer controlReadyNativeRegistry.mu.Unlock()

	entry := controlReadyNativeRegistry.byScope[scope]
	if _, stoodDown := beads.NativeStandDownFor(scope); stoodDown {
		// The process has fenced this scope's native store. Drop the handle
		// now; the factory refuses native for the scope until preflight
		// passes again, which the next revalidation re-checks.
		if entry != nil {
			controlReadyNativeReleaseLocked(scope, entry)
		}
		controlReadyNativeRegistry.byScope[scope] = &controlReadyNativeEntry{checkedAt: time.Now()}
		return nil, false
	}
	if entry != nil && time.Since(entry.checkedAt) < controlReadyNativeRevalidate {
		return entry.store, entry.store != nil
	}
	if entry != nil {
		controlReadyNativeReleaseLocked(scope, entry)
	}
	store, native, err := controlReadyNativeOpenFn(dir, cityPath, cfg)
	if err != nil {
		log.Printf("control-ready native: opening %s: %v (keeping the bd snapshot)", scope, err)
	}
	if !native {
		store = nil
	}
	controlReadyNativeRegistry.byScope[scope] = &controlReadyNativeEntry{store: store, checkedAt: time.Now()}
	return store, store != nil
}

// controlReadyNativeScopeEligible reports whether dir's scope can be served by
// the native store at all. File and exec providers never are, so they skip
// the factory open (and its preflight) entirely.
func controlReadyNativeScopeEligible(dir, cityPath string) bool {
	provider := strings.TrimSpace(rawBeadsProviderForScope(resolveStoreScopeRoot(cityPath, dir), cityPath))
	return provider != "file" && !strings.HasPrefix(provider, "exec:")
}

// controlReadyNativeInvalidateStore drops dir's verdict when store is the
// native handle it holds, so the next prime re-opens the scope through the
// factory. A prime that failed on the native store calls it: the failing prime
// itself still answers through the bd fallback scan, and a broken handle is
// never reused.
func controlReadyNativeInvalidateStore(dir, cityPath string, store beads.Store) {
	scope := resolveStoreScopeRoot(cityPath, dir)
	controlReadyNativeRegistry.mu.Lock()
	defer controlReadyNativeRegistry.mu.Unlock()
	if entry, ok := controlReadyNativeRegistry.byScope[scope]; ok && entry.store != nil && entry.store == store {
		controlReadyNativeReleaseLocked(scope, entry)
	}
}

func controlReadyNativeReleaseLocked(scope string, entry *controlReadyNativeEntry) {
	delete(controlReadyNativeRegistry.byScope, scope)
	if entry.store == nil {
		return
	}
	if err := closeBeadStoreHandle(entry.store); err != nil {
		log.Printf("control-ready native: closing native store for %s: %v", scope, err)
	}
}

// invalidateControlReadyCache drops dir's primed control-ready snapshot so the
// next ready scan re-reads the ledger instead of reusing a snapshot taken
// before this process's own writes. The drain loop calls it after a cycle that
// processed a control bead: without it the TTL-cached snapshot re-offers the
// bead it just closed, which ProcessControl no-ops on (and the drain counts as
// progress) until the TTL lapses, and the idle retries that exist to catch
// the work that dispatch just unblocked read the stale snapshot too.
func invalidateControlReadyCache(dir string) {
	controlReadyCacheRegistry.mu.Lock()
	delete(controlReadyCacheRegistry.byDir, dir)
	controlReadyCacheRegistry.mu.Unlock()
}
