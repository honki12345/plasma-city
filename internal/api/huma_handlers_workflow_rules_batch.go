package api

import (
	"errors"
	"strings"
	"sync"

	"github.com/honki12345/plasma-city/internal/beadmeta"
	"github.com/honki12345/plasma-city/internal/beads"
)

// Batched reads for the workflow & rules view.
//
// Placing a card on its current step needs each open step's down dependencies
// and the status of whatever blocks it. Asked one bead at a time that is a
// DepList per step plus a Get per blocker, and on a bd-backed store each of
// those is a bd subprocess: a stalled 27-step inbox card cost ~60 of them, and
// six such cards took the view to ~55 s. Here the reads are made once per
// store for the whole batch of runs - one DepListBatch, one GetExactBatch -
// and a bead already listed as a member is never asked for again. Anything the
// batch could not answer falls back to the per-id live read, so a store
// without the batch capabilities (or a batch read that fails) behaves exactly
// as before, only slower.

// workflowMemberListConcurrency bounds the parallel member List calls per
// store (each one is a live read; on bd a subprocess pair).
const workflowMemberListConcurrency = 4

// workflowBatchChunk bounds ids per batched read so a bd argv stays modest.
const workflowBatchChunk = 200

type workflowRunCandidate struct {
	storeRef string
	store    beads.Store
	live     beads.LiveReader
	root     beads.Bead
	name     string
}

// buildWorkflowCards assembles a card for each candidate. cards[i] and errs[i]
// answer batch[i]; a non-nil errs[i] means that run could not be read.
func buildWorkflowCards(batch []workflowRunCandidate) ([]WorkflowCard, []error) {
	cards := make([]WorkflowCard, len(batch))
	errs := make([]error, len(batch))
	groups := map[string][]int{}
	var order []string
	for i, cand := range batch {
		if _, ok := groups[cand.storeRef]; !ok {
			order = append(order, cand.storeRef)
		}
		groups[cand.storeRef] = append(groups[cand.storeRef], i)
	}
	for _, ref := range order {
		idx := groups[ref]
		first := batch[idx[0]]
		members := make([][]beads.Bead, len(idx))
		memberErrs := make([]error, len(idx))
		var wg sync.WaitGroup
		sem := make(chan struct{}, workflowMemberListConcurrency)
		for k, i := range idx {
			wg.Add(1)
			sem <- struct{}{}
			go func(k int, cand workflowRunCandidate) {
				defer wg.Done()
				defer func() { <-sem }()
				members[k], memberErrs[k] = workflowCardMembers(cand.live, cand.root.ID)
			}(k, batch[i])
		}
		wg.Wait()

		lookup := newWorkflowRunLookup(first.live)
		var ok []int
		for k, i := range idx {
			if memberErrs[k] != nil {
				errs[i] = memberErrs[k]
				continue
			}
			ok = append(ok, k)
			lookup.remember(batch[i].root)
			for _, b := range members[k] {
				lookup.remember(b)
			}
		}

		// Every bead whose down edges a card may consult: the input convoy
		// (when the root names no source bead) and each unfinished member of
		// an unfinished run. A superset of what workflowCardFor asks for is
		// fine - it costs nothing extra in one read.
		var anchors []string
		for _, k := range ok {
			root := batch[idx[k]].root
			if strings.TrimSpace(root.Metadata[beadmeta.SourceBeadIDMetadataKey]) == "" {
				if convoyID := strings.TrimSpace(root.Metadata[beadmeta.InputConvoyIDMetadataKey]); convoyID != "" {
					anchors = append(anchors, convoyID)
				}
			}
			if root.Status == "closed" {
				continue
			}
			for _, b := range members[k] {
				if b.ID != root.ID && b.Status != "closed" {
					anchors = append(anchors, b.ID)
				}
			}
		}
		lookup.prefetchDeps(first.store, anchors)

		// Every bead whose title or status a card may consult and that is not
		// already a listed member: source cards, convoy-tracked cards, and
		// blockers outside the run.
		var want []string
		for _, k := range ok {
			root := batch[idx[k]].root
			if src := strings.TrimSpace(root.Metadata[beadmeta.SourceBeadIDMetadataKey]); src != "" {
				want = append(want, src)
			}
		}
		for _, id := range anchors {
			for _, d := range lookup.deps[id] {
				if d.DependsOnID != "" && (d.Type == "blocks" || d.Type == "tracks") {
					want = append(want, d.DependsOnID)
				}
			}
		}
		lookup.prefetchBeads(first.store, want)

		for _, k := range ok {
			i := idx[k]
			cards[i] = workflowCardFor(lookup, batch[i].root, members[k])
		}
	}
	return cards, errs
}

// workflowRunLookup answers Get and down DepList from batched reads, falling
// back to the live reader for anything the batch did not cover. It is used
// from one goroutine.
type workflowRunLookup struct {
	live  beads.LiveReader
	beads map[string]beads.Bead
	deps  map[string][]beads.Dep
}

func newWorkflowRunLookup(live beads.LiveReader) *workflowRunLookup {
	return &workflowRunLookup{live: live, beads: map[string]beads.Bead{}, deps: map[string][]beads.Dep{}}
}

func (l *workflowRunLookup) remember(b beads.Bead) {
	if b.ID != "" {
		l.beads[b.ID] = b
	}
}

func (l *workflowRunLookup) Get(id string) (beads.Bead, error) {
	if b, ok := l.beads[id]; ok {
		return b, nil
	}
	b, err := l.live.Get(id)
	if err == nil {
		l.beads[id] = b
	}
	return b, err
}

func (l *workflowRunLookup) DepList(id, direction string) ([]beads.Dep, error) {
	if direction == "down" {
		if d, ok := l.deps[id]; ok {
			return d, nil
		}
	}
	d, err := l.live.DepList(id, direction)
	if err == nil && direction == "down" {
		l.deps[id] = d
	}
	return d, err
}

// prefetchDeps records the down edges of ids with batched reads. On any
// failure, an unsupported store, or an answer that names no anchor at all (bd
// reports a single missing id by failing the whole batch, which reads back as
// "no edges anywhere"), nothing is recorded for that chunk and DepList falls
// back to per-id reads.
func (l *workflowRunLookup) prefetchDeps(store beads.Store, ids []string) {
	ids = workflowUniqueIDs(ids, func(id string) bool { _, ok := l.deps[id]; return ok })
	if len(ids) == 0 {
		return
	}
	for _, layer := range workflowStoreLayers(store) {
		batch, ok := layer.(beads.DependencyBatchLister)
		if !ok {
			continue
		}
		if l.prefetchDepsWith(batch, ids) {
			return
		}
	}
}

// prefetchDepsWith reports false when this layer only forwards the capability
// to a store that lacks it, so the caller tries the next layer down.
func (l *workflowRunLookup) prefetchDepsWith(batch beads.DependencyBatchLister, ids []string) bool {
	for start := 0; start < len(ids); start += workflowBatchChunk {
		chunk := ids[start:min(start+workflowBatchChunk, len(ids))]
		got, err := batch.DepListBatch(chunk)
		if errors.Is(err, beads.ErrDepListBatchUnsupported) {
			return false
		}
		if err != nil || len(got) == 0 {
			continue
		}
		for _, id := range chunk {
			l.deps[id] = workflowDownDeps(id, got[id])
		}
	}
	return true
}

// prefetchBeads records ids not already known with exact batched reads. Ids
// the batch did not answer exactly are left to Get.
func (l *workflowRunLookup) prefetchBeads(store beads.Store, ids []string) {
	ids = workflowUniqueIDs(ids, func(id string) bool { _, ok := l.beads[id]; return ok })
	if len(ids) == 0 {
		return
	}
	for _, layer := range workflowStoreLayers(store) {
		getter, ok := layer.(beads.ExactBatchGetter)
		if !ok {
			continue
		}
		if l.prefetchBeadsWith(getter, ids) {
			return
		}
	}
}

func (l *workflowRunLookup) prefetchBeadsWith(getter beads.ExactBatchGetter, ids []string) bool {
	for start := 0; start < len(ids); start += workflowBatchChunk {
		chunk := ids[start:min(start+workflowBatchChunk, len(ids))]
		found, _, err := getter.GetExactBatch(chunk)
		if errors.Is(err, beads.ErrExactBatchGetUnsupported) {
			return false
		}
		if err != nil {
			continue
		}
		for id, b := range found {
			l.beads[id] = b
		}
	}
	return true
}

// workflowDownDeps keeps only edges anchored at id, normalized the way DepList
// reports them.
func workflowDownDeps(id string, deps []beads.Dep) []beads.Dep {
	out := make([]beads.Dep, 0, len(deps))
	for _, d := range deps {
		if d.IssueID != "" && d.IssueID != id {
			continue
		}
		if d.Type == "" {
			d.Type = "blocks"
		}
		out = append(out, d)
	}
	return out
}

func workflowUniqueIDs(ids []string, known func(string) bool) []string {
	seen := make(map[string]bool, len(ids))
	out := make([]string, 0, len(ids))
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" || seen[id] || known(id) {
			continue
		}
		seen[id] = true
		out = append(out, id)
	}
	return out
}

// workflowStoreLayers lists store and the stores it wraps (cache, policy and
// class wrappers), outermost first. Optional batch capabilities are not
// promoted through those wrappers, so the batch reads look for the first layer
// that has them. Reading below the cache is what the live handle does anyway.
//
// residency:allow — the wrapper layers of ONE store already chosen by
// workflowStores, not an enumeration of stores; nothing is routed here.
func workflowStoreLayers(store beads.Store) []beads.Store {
	var layers []beads.Store
	for i := 0; store != nil && i < 8; i++ {
		layers = append(layers, store)
		switch v := store.(type) {
		case interface{ Backing() beads.Store }:
			store = v.Backing()
		case interface{ ConditionalWritesResolveTarget() beads.Store }:
			store = v.ConditionalWritesResolveTarget()
		default:
			store = nil
		}
	}
	return layers
}
