package beads_test

import (
	"testing"

	"github.com/honki12345/plasma-city/internal/beads"
)

// An out-of-process write (another process's `pc mail send`) lands in the
// backing store without touching the cache. MarkStale is how the controller
// tells the cache about it: the next cached read installs the row by id.
func TestCachingStoreMarkStaleInstallsOutOfProcessCreate(t *testing.T) {
	backing := beads.NewMemStore()
	cache := beads.NewCachingStoreForTest(backing, nil)
	if err := cache.PrimeActive(); err != nil {
		t.Fatalf("PrimeActive: %v", err)
	}
	created, err := backing.Create(beads.Bead{Type: "message", Assignee: "mayor", Title: "fresh"})
	if err != nil {
		t.Fatalf("backing Create: %v", err)
	}
	query := beads.ListQuery{Type: "message", Status: "open", Assignees: []string{"mayor"}, TierMode: beads.TierBoth}

	before, err := cache.List(query)
	if err != nil {
		t.Fatalf("cached List before MarkStale: %v", err)
	}
	if len(before) != 0 {
		t.Fatalf("cached List before MarkStale = %#v, want the cache not to know the out-of-process create yet", before)
	}

	cache.MarkStale(created.ID)
	after, err := cache.List(query)
	if err != nil {
		t.Fatalf("cached List after MarkStale: %v", err)
	}
	if len(after) != 1 || after[0].ID != created.ID {
		t.Fatalf("cached List after MarkStale = %#v, want %s refreshed from backing", after, created.ID)
	}
}

func TestCachingStoreMarkStaleRefreshesOutOfProcessUpdate(t *testing.T) {
	backing := beads.NewMemStore()
	msg, err := backing.Create(beads.Bead{Type: "message", Assignee: "mayor", Title: "hello"})
	if err != nil {
		t.Fatalf("backing Create: %v", err)
	}
	cache := beads.NewCachingStoreForTest(backing, nil)
	if err := cache.PrimeActive(); err != nil {
		t.Fatalf("PrimeActive: %v", err)
	}
	if err := backing.SetMetadata(msg.ID, "mail.read", "true"); err != nil {
		t.Fatalf("backing SetMetadata: %v", err)
	}

	cache.MarkStale(msg.ID)
	got, err := cache.List(beads.ListQuery{Type: "message", Status: "open", TierMode: beads.TierBoth})
	if err != nil {
		t.Fatalf("cached List: %v", err)
	}
	if len(got) != 1 || got[0].Metadata["mail.read"] != "true" {
		t.Fatalf("cached List = %#v, want mail.read=true refreshed from backing", got)
	}
}

func TestCachingStoreMarkStaleIgnoresForeignPrefixAndBlankIDs(t *testing.T) {
	backing := beads.NewMemStore()
	cache := beads.NewCachingStoreForTestWithPrefix(backing, "ca", nil)
	if err := cache.PrimeActive(); err != nil {
		t.Fatalf("PrimeActive: %v", err)
	}
	query := beads.ListQuery{Status: "open"}
	if _, ok := cache.CachedList(query); !ok {
		t.Fatal("CachedList before MarkStale declined; want a clean primed cache")
	}

	cache.MarkStale("", "  ", "other-1")
	if _, ok := cache.CachedList(query); !ok {
		t.Fatal("CachedList declined after marking blank and foreign ids; want them ignored (no dirty rows)")
	}

	cache.MarkStale("ca-1")
	if _, ok := cache.CachedList(query); ok {
		t.Fatal("CachedList served after marking an owned id stale; want it to decline until the row is refreshed")
	}
}
