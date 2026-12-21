package main

import (
	"context"
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"github.com/honki12345/plasma-city/internal/beads"
	"github.com/honki12345/plasma-city/internal/events"
	"github.com/honki12345/plasma-city/internal/orders"
)

func recordBeadCreated(t *testing.T, ep *events.Fake, payload string) {
	t.Helper()
	ep.Record(events.Event{Type: events.BeadCreated, Actor: "test", Payload: json.RawMessage(payload)})
}

func mustMemoryDispatcher(t *testing.T, d orderDispatcher) *memoryOrderDispatcher {
	t.Helper()
	m, ok := d.(*memoryOrderDispatcher)
	if !ok || m == nil {
		t.Fatalf("dispatcher = %T, want *memoryOrderDispatcher", d)
	}
	return m
}

const (
	taskCreated = `{"id":"ca-t","issue_type":"task","metadata":{"pc.routed_to":"inbox.witness"}}`
	gateCreated = `{"id":"ca-g","issue_type":"gate","await_type":"human"}`
)

// TestOrderDispatchEventOnMatchLifecycle drives one on_match exec order through
// the controller's arm/disarm cycle: unarmed after start (historical: any event
// of the type fires), armed after a success (unrelated events write no tracking
// bead and fork no script), a relevant event still fires, and a failed run
// disarms the filter again so the next event of the type retries it.
func TestOrderDispatchEventOnMatchLifecycle(t *testing.T) {
	store := beads.NewMemStore()
	eventLog := events.NewFake()
	recordBeadCreated(t, eventLog, taskCreated)

	var calls int
	fail := false
	execRun := func(context.Context, string, string, []string) ([]byte, error) {
		calls++
		if fail {
			return []byte("send failed"), fmt.Errorf("exit status 1")
		}
		return []byte("ok"), nil
	}
	order := orders.Order{
		Name:    "human-gate-mail",
		Trigger: "event",
		On:      events.BeadCreated,
		OnMatch: []string{"issue_type=gate"},
		Exec:    "scripts/human-gate-mail.sh new",
	}
	ad := mustMemoryDispatcher(t, buildOrderDispatcherFromListExec([]orders.Order{order}, store, eventLog, execRun, events.Discard))
	now := time.Now()
	tick := func() {
		now = now.Add(10 * time.Second)
		ad.dispatch(context.Background(), t.TempDir(), now)
		ad.drain(context.Background())
	}
	runs := func() int { return len(trackingBeads(t, store, "order-run:human-gate-mail")) }

	// 1) Fresh controller: unarmed, so an unrelated event still fires once.
	tick()
	if calls != 1 || runs() != 1 {
		t.Fatalf("fresh start: exec calls=%d tracking=%d, want 1/1 (unarmed keeps historical behavior)", calls, runs())
	}
	if !ad.eventMatchArmed(order) {
		t.Fatal("filter not armed after a successful run")
	}

	// 2) Armed: a burst of unrelated events costs no run and no tracking bead.
	for i := 0; i < 5; i++ {
		recordBeadCreated(t, eventLog, taskCreated)
	}
	for i := 0; i < 3; i++ {
		tick()
	}
	if calls != 1 || runs() != 1 {
		t.Fatalf("armed, unrelated events: exec calls=%d tracking=%d, want 1/1", calls, runs())
	}
	head, _ := eventLog.LatestSeq()
	if got := ad.eventScanHint(order); got != head {
		t.Fatalf("scan hint = %d, want %d (unrelated events ruled out once)", got, head)
	}

	// 3) A relevant event mixed into unrelated ones fires exactly once.
	recordBeadCreated(t, eventLog, taskCreated)
	recordBeadCreated(t, eventLog, gateCreated)
	recordBeadCreated(t, eventLog, taskCreated)
	tick()
	tick()
	if calls != 2 || runs() != 2 {
		t.Fatalf("relevant event: exec calls=%d tracking=%d, want 2/2", calls, runs())
	}

	// 4) An incomplete payload cannot be judged, so it fails open and fires.
	eventLog.Record(events.Event{Type: events.BeadCreated, Actor: "test"})
	tick()
	if calls != 3 {
		t.Fatalf("payload-less event: exec calls=%d, want 3 (fail open)", calls)
	}

	// 5) A failed run disarms: the next event of the type retries it, even an
	//    unrelated one, exactly like before on_match.
	fail = true
	recordBeadCreated(t, eventLog, gateCreated)
	tick()
	if calls != 4 {
		t.Fatalf("gate after success: exec calls=%d, want 4", calls)
	}
	if ad.eventMatchArmed(order) {
		t.Fatal("filter still armed after a failed run")
	}
	fail = false
	recordBeadCreated(t, eventLog, taskCreated)
	tick()
	if calls != 5 {
		t.Fatalf("retry after failure: exec calls=%d, want 5 (unarmed retry on any event)", calls)
	}
	if !ad.eventMatchArmed(order) {
		t.Fatal("filter not re-armed after the retry succeeded")
	}
	recordBeadCreated(t, eventLog, taskCreated)
	tick()
	if calls != 5 {
		t.Fatalf("re-armed: exec calls=%d, want 5", calls)
	}
}

// TestOrderDispatchEventOnMatchRestartStartsUnarmed proves a controller
// restart cannot strand work: the new dispatcher starts unarmed and replays
// from the persisted cursor, so an event that arrived while the old one was
// down still fires even though it does not match on_match.
func TestOrderDispatchEventOnMatchRestartStartsUnarmed(t *testing.T) {
	store := beads.NewMemStore()
	eventLog := events.NewFake()
	recordBeadCreated(t, eventLog, gateCreated)
	var calls int
	execRun := func(context.Context, string, string, []string) ([]byte, error) {
		calls++
		return []byte("ok"), nil
	}
	order := orders.Order{
		Name: "human-gate-mail", Trigger: "event", On: events.BeadCreated,
		OnMatch: []string{"issue_type=gate"}, Exec: "scripts/human-gate-mail.sh new",
	}
	first := buildOrderDispatcherFromListExec([]orders.Order{order}, store, eventLog, execRun, events.Discard)
	first.dispatch(context.Background(), t.TempDir(), time.Now())
	first.drain(context.Background())
	if calls != 1 {
		t.Fatalf("first controller: exec calls=%d, want 1", calls)
	}

	recordBeadCreated(t, eventLog, taskCreated) // arrives "while restarting"
	second := buildOrderDispatcherFromListExec([]orders.Order{order}, store, eventLog, execRun, events.Discard)
	second.dispatch(context.Background(), t.TempDir(), time.Now().Add(time.Minute))
	second.drain(context.Background())
	if calls != 2 {
		t.Fatalf("restarted controller: exec calls=%d, want 2 (starts unarmed)", calls)
	}
	// Nothing left behind the persisted cursor: no replay loop.
	second.dispatch(context.Background(), t.TempDir(), time.Now().Add(2*time.Minute))
	second.drain(context.Background())
	if calls != 2 {
		t.Fatalf("restarted controller second tick: exec calls=%d, want 2", calls)
	}
}

// TestOrderDispatchEventWithoutOnMatchUnchanged pins that orders without
// on_match (cascade-nudge, route-human-reply) keep firing on every event.
func TestOrderDispatchEventWithoutOnMatchUnchanged(t *testing.T) {
	store := beads.NewMemStore()
	eventLog := events.NewFake()
	var calls int
	execRun := func(context.Context, string, string, []string) ([]byte, error) {
		calls++
		return []byte("ok"), nil
	}
	order := orders.Order{Name: "cascade", Trigger: "event", On: events.BeadCreated, Exec: "scripts/cascade.sh"}
	ad := mustMemoryDispatcher(t, buildOrderDispatcherFromListExec([]orders.Order{order}, store, eventLog, execRun, events.Discard))
	now := time.Now()
	for i := 1; i <= 3; i++ {
		recordBeadCreated(t, eventLog, taskCreated)
		now = now.Add(10 * time.Second)
		ad.dispatch(context.Background(), t.TempDir(), now)
		ad.drain(context.Background())
		if calls != i {
			t.Fatalf("tick %d: exec calls=%d, want %d", i, calls, i)
		}
	}
	if ad.eventMatchArmed(order) {
		t.Fatal("an order without on_match must never arm")
	}
}
