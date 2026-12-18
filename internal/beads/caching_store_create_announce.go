package beads

import (
	"sort"
	"time"
)

// This file holds the CachingStore's bead.created bookkeeping for rows another
// process created (pc bd create, pc bd gate create, an agent running bd).
//
// The design is that the reconcile pass synthesizes bead.created for every
// active row it finds that the cache does not hold (reconcileMergeDecision).
// But a live list (refreshCachedBeads), a dirty-row Get, or one of the
// cache's own writes to that row (pc.routed_to stamping, a dep add) can be
// the first to see such a row, and each of them installed it silently. The
// reconcile pass then found it already cached and announced nothing, so the
// create was never announced at all: on a busy city about half of the cards
// written by bd never got a bead.created, and every order triggered by it
// (notify-on-human-gate-creation, among others) silently skipped them.
//
// It is the bead.created twin of unannouncedCloses: an absorb that opts in
// (absorbOpts.announceNew) and installs an active row over no cached row
// queues it, and the next notification drains the queue as bead.created,
// ahead of whatever the triggering write announces, so a consumer sees the
// create before the update. Only a live cache queues: before the full prime
// the cache does not hold every active row, so a missing row proves nothing.

// recentCreateAnnounceWindow bounds how long the cache remembers a create it
// announced from a read, so its own Create (or graph apply) that raced the
// read does not announce the same create again.
const recentCreateAnnounceWindow = time.Minute

// trackNewRowLocked queues id's bead.created when an opting-in absorb
// installed an active row the cache did not hold, had not tombstoned and had
// not marked dirty. It runs before absorbFreshLocked clears the dirty mark.
// Caller must hold c.mu in write mode.
func (c *CachingStore) trackNewRowLocked(id string, hadPrevious, tombstoned bool, installed Bead, opts absorbOpts) {
	if !opts.announceNew || hadPrevious || tombstoned || c.state != cacheLive {
		return
	}
	if _, dirty := c.dirty[id]; dirty {
		// A dirty mark names a row the cache knows and dropped on purpose (a
		// conditional write evicts its row dirty); it is not new.
		return
	}
	if !cacheFullScanQuery().Matches(installed) {
		// The reconcile pass would not list it either (a closed row), so it
		// would never have announced it.
		return
	}
	if _, announced := c.recentCreateAnnounced[id]; announced {
		return
	}
	if c.unannouncedCreates == nil {
		c.unannouncedCreates = make(map[string]Bead)
	}
	c.unannouncedCreates[id] = cloneBead(installed)
	c.hasUnannouncedCreates.Store(true)
}

// dropQueuedCreateLocked removes id's queued create and reports whether one
// was queued. Caller must hold c.mu in write mode.
func (c *CachingStore) dropQueuedCreateLocked(id string) bool {
	if _, queued := c.unannouncedCreates[id]; !queued {
		return false
	}
	delete(c.unannouncedCreates, id)
	c.hasUnannouncedCreates.Store(len(c.unannouncedCreates) > 0)
	return true
}

// claimCreateLocked is called by a write of this cache that created id and is
// about to announce its bead.created. It drops a create a read queued for the
// row in the meantime (the write announces it instead) and reports whether
// the write still owns the announcement: it does not when a read already
// announced this create. Caller must hold c.mu in write mode.
func (c *CachingStore) claimCreateLocked(id string, now time.Time) bool {
	c.dropQueuedCreateLocked(id)
	at, announced := c.recentCreateAnnounced[id]
	if !announced {
		return true
	}
	delete(c.recentCreateAnnounced, id)
	return now.Sub(at) > recentCreateAnnounceWindow
}

// takeUnannouncedCreatesLocked drains the queued creates in id order and
// remembers them as announced (recentCreateAnnounced). Caller must hold c.mu
// in write mode.
func (c *CachingStore) takeUnannouncedCreatesLocked(now time.Time) []Bead {
	if len(c.unannouncedCreates) == 0 {
		return nil
	}
	ids := make([]string, 0, len(c.unannouncedCreates))
	for id := range c.unannouncedCreates {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for id, at := range c.recentCreateAnnounced {
		if now.Sub(at) > recentCreateAnnounceWindow {
			delete(c.recentCreateAnnounced, id)
		}
	}
	if c.recentCreateAnnounced == nil {
		c.recentCreateAnnounced = make(map[string]time.Time, len(ids))
	}
	created := make([]Bead, 0, len(ids))
	for _, id := range ids {
		created = append(created, c.unannouncedCreates[id])
		c.recentCreateAnnounced[id] = now
	}
	c.unannouncedCreates = nil
	c.hasUnannouncedCreates.Store(false)
	return created
}

// announceUnannouncedCreates emits bead.created for every create queued by
// trackNewRowLocked. Draining under c.mu makes each queued create go out
// exactly once however many goroutines race here. Callers must not hold c.mu.
func (c *CachingStore) announceUnannouncedCreates() {
	if !c.hasUnannouncedCreates.Load() {
		return
	}
	c.mu.Lock()
	created := c.takeUnannouncedCreatesLocked(time.Now())
	c.mu.Unlock()
	for _, b := range created {
		c.emitChange("bead.created", b)
	}
}
