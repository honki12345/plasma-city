package main

import (
	"strings"

	"github.com/honki12345/plasma-city/internal/orders"
)

// orderEventScanHint is the highest event seq an armed on_match check has
// already read and ruled out for one order, tagged with the filter it was
// judged under.
type orderEventScanHint struct {
	signature string
	seq       uint64
}

// eventMatchSignature identifies the filter an on_match judgement was made
// under. Empty for orders without on_match, which never arm.
func eventMatchSignature(a orders.Order) string {
	if a.Trigger != "event" || len(a.OnMatch) == 0 {
		return ""
	}
	return a.On + "\x00" + strings.Join(a.OnMatch, "\x00")
}

// eventMatchArmed reports whether an event order's on_match filter applies to
// this tick's trigger check.
//
// The filter is armed only after the order completed a run successfully in
// THIS process. Until then — a fresh controller start, or any run that failed
// (exit non-zero, timeout, env or cursor-label failure) — the trigger behaves
// exactly as it did before on_match existed: any non-bookkeeping event of
// type On fires it. The order scripts this fronts look back over a time
// window and retry what they could not finish on their next run, and before
// on_match that next run came from whatever unrelated event arrived next. Keeping
// the unfiltered trigger until a success is observed preserves that retry path
// across failures and restarts (in-memory state cannot carry a pending retry
// over a restart, so a restart conservatively starts unarmed) at the cost of
// at most one extra run per order per restart or failure.
func (m *memoryOrderDispatcher) eventMatchArmed(a orders.Order) bool {
	sig := eventMatchSignature(a)
	if sig == "" {
		return false
	}
	m.eventMatchMu.Lock()
	defer m.eventMatchMu.Unlock()
	return m.eventMatchArmedS[a.ScopedName()] == sig
}

// setEventMatchArmed arms (after a successful run) or disarms (when a run is
// launched) an order's on_match filter. Disarming also drops the scan hint:
// the next armed check starts from the cursor that run persisted.
func (m *memoryOrderDispatcher) setEventMatchArmed(a orders.Order, armed bool) {
	sig := eventMatchSignature(a)
	if sig == "" {
		return
	}
	scoped := a.ScopedName()
	m.eventMatchMu.Lock()
	defer m.eventMatchMu.Unlock()
	if !armed {
		delete(m.eventMatchArmedS, scoped)
		delete(m.eventScanHints, scoped)
		return
	}
	if m.eventMatchArmedS == nil {
		m.eventMatchArmedS = make(map[string]string)
	}
	m.eventMatchArmedS[scoped] = sig
}

// eventScanHint returns the seq through which an armed on_match check has
// already ruled every event out, or 0.
func (m *memoryOrderDispatcher) eventScanHint(a orders.Order) uint64 {
	sig := eventMatchSignature(a)
	if sig == "" {
		return 0
	}
	m.eventMatchMu.Lock()
	defer m.eventMatchMu.Unlock()
	hint, ok := m.eventScanHints[a.ScopedName()]
	if !ok || hint.signature != sig {
		return 0
	}
	return hint.seq
}

// rememberEventScanHint records that an armed on_match check read events up
// to seq and none warranted a run. It never moves the hint backwards, and it
// is ignored once the filter has been disarmed by a launch in the meantime.
func (m *memoryOrderDispatcher) rememberEventScanHint(a orders.Order, seq uint64) {
	sig := eventMatchSignature(a)
	if sig == "" || seq == 0 {
		return
	}
	scoped := a.ScopedName()
	m.eventMatchMu.Lock()
	defer m.eventMatchMu.Unlock()
	if m.eventMatchArmedS[scoped] != sig {
		return
	}
	if cur, ok := m.eventScanHints[scoped]; ok && cur.signature == sig && cur.seq >= seq {
		return
	}
	if m.eventScanHints == nil {
		m.eventScanHints = make(map[string]orderEventScanHint)
	}
	m.eventScanHints[scoped] = orderEventScanHint{signature: sig, seq: seq}
}
