package api

import (
	"errors"
	"sort"
	"strings"
	"time"

	"github.com/honki12345/plasma-city/internal/beads"
	"github.com/honki12345/plasma-city/internal/runproj"
)

// Live root check for the runs views.
//
// The runs views fold the event log, and the event log only learns a bead
// changed when something emits for it. A root closed outside the cache's
// sight - `bd close` from a shell, a CLI sweep, or a close the cache
// reconciler never diffed - leaves the fold holding the last snapshot it saw,
// so the run stays "active" forever (calabii ca-nam, 2026-12-17: closed with
// pc.outcome=fail at 02:55Z, still listed active with its last in-progress
// members hours later).
//
// So before answering, every run the fold still calls non-terminal has its
// root re-read from the store - one batched read per store for the handful of
// unfinished runs, cached for a few seconds because the dashboard polls - and
// a root the store reports closed replaces the folded one. Terminal runs are
// never re-read: closure only moves one way.

const (
	// runLiveRootsMax bounds how many unfinished roots one request re-reads.
	runLiveRootsMax = 200
	// runLiveRootsTTL is how long a live root read is reused across polls.
	runLiveRootsTTL = 5 * time.Second
	// runLiveRootsCacheKeyPrefix namespaces the cached live reads.
	runLiveRootsCacheKeyPrefix = "runs:live-roots:"
)

// runNonTerminal reports whether a canonical status can still change.
func runNonTerminal(status runproj.CanonicalRunStatus) bool {
	switch status {
	case runproj.CanonicalRunStatusPending, runproj.CanonicalRunStatusActive,
		runproj.CanonicalRunStatusWaiting, runproj.CanonicalRunStatusCanceling:
		return true
	}
	return false
}

// withLiveRunRoots returns fold beads in which the root of every listed run
// that the store now reports closed is replaced by the store's copy, and
// whether anything was replaced (the input is never modified).
func (s *Server) withLiveRunRoots(foldBeads []beads.Bead, runIDs []string) ([]beads.Bead, bool) {
	if len(runIDs) == 0 {
		return foldBeads, false
	}
	if len(runIDs) > runLiveRootsMax {
		runIDs = runIDs[:runLiveRootsMax]
	}
	live := s.liveRunRoots(runIDs)
	if len(live) == 0 {
		return foldBeads, false
	}
	out := make([]beads.Bead, len(foldBeads))
	copy(out, foldBeads)
	changed := false
	for i := range out {
		b, ok := live[out[i].ID]
		if !ok || strings.TrimSpace(b.Status) != "closed" || strings.TrimSpace(out[i].Status) == "closed" {
			continue
		}
		// Keep fold-only fields a store read may not carry, take the
		// store's lifecycle.
		merged := out[i]
		merged.Status = b.Status
		if !b.UpdatedAt.IsZero() {
			merged.UpdatedAt = b.UpdatedAt
		}
		md := make(map[string]string, len(merged.Metadata)+len(b.Metadata))
		for k, v := range merged.Metadata {
			md[k] = v
		}
		for k, v := range b.Metadata {
			md[k] = v
		}
		merged.Metadata = md
		out[i] = merged
		changed = true
	}
	if !changed {
		return foldBeads, false
	}
	return out, true
}

// liveRunRoots reads the given roots from the workflow stores, batched per
// store where the store supports it.
func (s *Server) liveRunRoots(ids []string) map[string]beads.Bead {
	sorted := append([]string(nil), ids...)
	sort.Strings(sorted)
	key := runLiveRootsCacheKeyPrefix + s.state.CityName() + ":" + strings.Join(sorted, ",")
	if cached, ok := s.cachedResponseWithinAge(key, runLiveRootsTTL); ok {
		if m, ok := cached.(map[string]beads.Bead); ok {
			return m
		}
	}
	found := map[string]beads.Bead{}
	remaining := sorted
	for _, info := range workflowStores(s.state) {
		if info.store == nil || len(remaining) == 0 {
			continue
		}
		lookup := newWorkflowRunLookup(beads.HandlesFor(info.store).Live)
		batched := false
		for _, layer := range workflowStoreLayers(info.store) {
			if getter, ok := layer.(beads.ExactBatchGetter); ok && lookup.prefetchBeadsWith(getter, remaining) {
				batched = true
				break
			}
		}
		var next []string
		for _, id := range remaining {
			if b, ok := lookup.beads[id]; ok {
				found[id] = b
				continue
			}
			if !batched {
				b, err := lookup.live.Get(id)
				if err == nil {
					found[id] = b
					continue
				}
				if !errors.Is(err, beads.ErrNotFound) {
					// Unknown: leave the folded root as it is.
					continue
				}
			}
			next = append(next, id)
		}
		remaining = next
	}
	s.storeResponse(key, 0, found)
	return found
}

// runFoldNonTerminalIDs lists the runs the fold still considers unfinished.
func runFoldNonTerminalIDs(foldBeads []beads.Bead, lanes []runproj.RunLane) []string {
	byID := beadsByID(foldBeads)
	started := countStartedMembersByRun(foldBeads, lanes)
	var ids []string
	for _, lane := range lanes {
		root, found := byID[lane.ID]
		if !found {
			continue
		}
		if runNonTerminal(runproj.CanonicalRunStatusForLane(lane, &root, started[lane.ID])) {
			ids = append(ids, lane.ID)
		}
	}
	return ids
}

// liveRunLane applies the live root check to one run and rebuilds its lane
// when the root changed.
func (s *Server) liveRunLane(foldBeads []beads.Bead, lane runproj.RunLane, runID string) ([]beads.Bead, runproj.RunLane) {
	ids := runFoldNonTerminalIDs(foldBeads, []runproj.RunLane{lane})
	if len(ids) == 0 {
		return foldBeads, lane
	}
	live, changed := s.withLiveRunRoots(foldBeads, ids)
	if !changed {
		return foldBeads, lane
	}
	if rebuilt, ok := runproj.BuildRunLane(live, runID); ok {
		return live, rebuilt
	}
	return live, lane
}
