package beads

import (
	"context"
	"encoding/json"
	"sync"
	"testing"
)

type createNote struct {
	eventType string
	beadID    string
}

type createNoteLog struct {
	mu    sync.Mutex
	notes []createNote
}

func (l *createNoteLog) record(eventType, beadID string, _ json.RawMessage) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.notes = append(l.notes, createNote{eventType: eventType, beadID: beadID})
}

func (l *createNoteLog) forID(id string) []string {
	l.mu.Lock()
	defer l.mu.Unlock()
	var out []string
	for _, n := range l.notes {
		if n.beadID == id {
			out = append(out, n.eventType)
		}
	}
	return out
}

func primedCreateCache(t *testing.T, backing Store) (*CachingStore, *createNoteLog) {
	t.Helper()
	log := &createNoteLog{}
	c := NewCachingStoreForTest(backing, log.record)
	if err := c.Prime(context.Background()); err != nil {
		t.Fatalf("Prime: %v", err)
	}
	return c, log
}

func equalEvents(got, want []string) bool {
	if len(got) != len(want) {
		return false
	}
	for i := range got {
		if got[i] != want[i] {
			return false
		}
	}
	return true
}

// A gate another process created (pc bd gate create) that a live list reads
// before the reconcile pass is announced once, by the list, and the reconcile
// pass does not announce it again. Before, the list installed it silently and
// the reconcile then found it cached, so it was never announced.
func TestLiveListAnnouncesARowAnotherProcessCreated(t *testing.T) {
	t.Parallel()

	backing := NewMemStore()
	c, log := primedCreateCache(t, backing)
	gate, err := backing.Create(Bead{Title: "[결정] 시험", Type: "gate"})
	if err != nil {
		t.Fatalf("create gate behind the cache: %v", err)
	}

	if _, err := c.List(ListQuery{AllowScan: true, Live: true}); err != nil {
		t.Fatalf("live List: %v", err)
	}
	if got := log.forID(gate.ID); !equalEvents(got, []string{"bead.created"}) {
		t.Fatalf("events after live list = %v, want [bead.created]", got)
	}

	c.runReconciliation()
	if got := log.forID(gate.ID); !equalEvents(got, []string{"bead.created"}) {
		t.Fatalf("events after reconcile = %v, want the one bead.created only", got)
	}
}

// A card another process created that the cache's first touch is its own
// write (routing stamps pc.routed_to before any reconcile) is announced as
// created before the write's update.
func TestFirstWriteToARowAnotherProcessCreatedAnnouncesItsCreateFirst(t *testing.T) {
	t.Parallel()

	backing := NewMemStore()
	c, log := primedCreateCache(t, backing)
	card, err := backing.Create(Bead{Title: "card"})
	if err != nil {
		t.Fatalf("create card behind the cache: %v", err)
	}

	if err := c.SetMetadata(card.ID, "pc.routed_to", "inbox.intake"); err != nil {
		t.Fatalf("SetMetadata: %v", err)
	}
	if got := log.forID(card.ID); !equalEvents(got, []string{"bead.created", "bead.updated"}) {
		t.Fatalf("events = %v, want [bead.created bead.updated]", got)
	}
	c.runReconciliation()
	if got := log.forID(card.ID); !equalEvents(got, []string{"bead.created", "bead.updated"}) {
		t.Fatalf("events after reconcile = %v, want no second bead.created", got)
	}
}

// createRaceStore runs onCreate after the backing create lands and before the
// cache's Create absorbs the row: the window a concurrent live list can see
// the new row in.
type createRaceStore struct {
	*MemStore
	onCreate func()
}

func (s *createRaceStore) Create(b Bead) (Bead, error) {
	created, err := s.MemStore.Create(b)
	if err == nil && s.onCreate != nil {
		s.onCreate()
	}
	return created, err
}

// The cache's own create is announced exactly once even when a live list sees
// the row first and announces it.
func TestOwnCreateRacingALiveListIsAnnouncedOnce(t *testing.T) {
	t.Parallel()

	backing := &createRaceStore{MemStore: NewMemStore()}
	c, log := primedCreateCache(t, backing)
	backing.onCreate = func() {
		if _, err := c.List(ListQuery{AllowScan: true, Live: true}); err != nil {
			t.Errorf("live List inside create: %v", err)
		}
	}
	created, err := c.Create(Bead{Title: "own"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if got := log.forID(created.ID); !equalEvents(got, []string{"bead.created"}) {
		t.Fatalf("events = %v, want exactly one bead.created", got)
	}
}

// The cache's own create, with no racing reader, is announced once as before.
func TestOwnCreateIsAnnouncedOnce(t *testing.T) {
	t.Parallel()

	c, log := primedCreateCache(t, NewMemStore())
	created, err := c.Create(Bead{Title: "own"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if _, err := c.List(ListQuery{AllowScan: true, Live: true}); err != nil {
		t.Fatalf("live List: %v", err)
	}
	c.runReconciliation()
	if got := log.forID(created.ID); !equalEvents(got, []string{"bead.created"}) {
		t.Fatalf("events = %v, want exactly one bead.created", got)
	}
}

// A closed row a live list reads is history, not a create: the reconcile pass
// would never have listed it either.
func TestLiveListDoesNotAnnounceAClosedRowAsCreated(t *testing.T) {
	t.Parallel()

	backing := NewMemStore()
	c, log := primedCreateCache(t, backing)
	done, err := backing.Create(Bead{Title: "done"})
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	if err := backing.Close(done.ID); err != nil {
		t.Fatalf("close: %v", err)
	}
	if _, err := c.List(ListQuery{AllowScan: true, Live: true, IncludeClosed: true}); err != nil {
		t.Fatalf("live List: %v", err)
	}
	for _, ev := range log.forID(done.ID) {
		if ev == "bead.created" {
			t.Fatalf("closed row announced as created: %v", log.forID(done.ID))
		}
	}
}

// Before the full prime the cache does not hold every active row, so a row
// it does not hold proves nothing and is not announced.
func TestPartialCacheDoesNotAnnounceUnheldRowsAsCreated(t *testing.T) {
	t.Parallel()

	backing := NewMemStore()
	old, err := backing.Create(Bead{Title: "old"})
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	log := &createNoteLog{}
	c := NewCachingStoreForTest(backing, log.record)
	c.state = cachePartial
	if _, err := c.List(ListQuery{AllowScan: true, Live: true}); err != nil {
		t.Fatalf("live List: %v", err)
	}
	if got := log.forID(old.ID); len(got) != 0 {
		t.Fatalf("events = %v, want none before the full prime", got)
	}
}
