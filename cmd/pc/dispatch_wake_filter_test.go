package main

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/honki12345/plasma-city/internal/beads"
	"github.com/honki12345/plasma-city/internal/events"
	"github.com/honki12345/plasma-city/internal/session"
)

func beadEvent(t *testing.T, typ string, b beads.Bead, actor string) events.Event {
	t.Helper()
	payload, err := json.Marshal(b)
	if err != nil {
		t.Fatalf("marshal bead payload: %v", err)
	}
	return events.Event{Type: typ, Actor: actor, Subject: b.ID, Payload: payload}
}

func TestWorkflowEventRelevantSkipsOpenBookkeepingRecords(t *testing.T) {
	for _, tc := range []struct {
		name string
		evt  events.Event
	}{
		{"session heartbeat", beadEvent(t, events.BeadUpdated, beads.Bead{ID: "ca-s1", Type: session.BeadType, Status: "open"}, "cache-reconcile")},
		{"session created", beadEvent(t, events.BeadCreated, beads.Bead{ID: "ca-s2", Type: session.BeadType, Status: "open"}, "pc")},
		{"startup health episode", beadEvent(t, events.BeadUpdated, beads.Bead{ID: "ca-h1", Type: session.StartupHealthEpisodeType, Status: "in_progress"}, "cache-reconcile")},
	} {
		if workflowEventRelevant(tc.evt) {
			t.Errorf("%s: workflowEventRelevant = true, want false", tc.name)
		}
	}
}

func TestWorkflowEventRelevantKeepsEverythingThatCanChangeReadiness(t *testing.T) {
	for _, tc := range []struct {
		name string
		evt  events.Event
	}{
		// A close can unblock a dependent, whatever the bead's type.
		{"session closed", beadEvent(t, events.BeadClosed, beads.Bead{ID: "ca-s1", Type: session.BeadType, Status: "closed"}, "cache-reconcile")},
		// A post-close update can change the closed blocker's work outcome.
		{"closed session updated", beadEvent(t, events.BeadUpdated, beads.Bead{ID: "ca-s1", Type: session.BeadType, Status: "closed"}, "cache-reconcile")},
		// The reconciler re-emits every external write; work beads stay relevant.
		{"task via cache-reconcile", beadEvent(t, events.BeadUpdated, beads.Bead{ID: "ca-t1", Type: "task", Status: "open"}, "cache-reconcile")},
		{"task created", beadEvent(t, events.BeadCreated, beads.Bead{ID: "ca-t2", Type: "task", Status: "open"}, "human")},
		{"gate", beadEvent(t, events.BeadUpdated, beads.Bead{ID: "ca-g1", Type: "gate", Status: "open"}, "cache-reconcile")},
		{"message", beadEvent(t, events.BeadUpdated, beads.Bead{ID: "ca-m1", Type: "message", Status: "open"}, "cache-reconcile")},
		{"convoy", beadEvent(t, events.BeadUpdated, beads.Bead{ID: "ca-c1", Type: "convoy", Status: "open"}, "cache-reconcile")},
		{"molecule", beadEvent(t, events.BeadUpdated, beads.Bead{ID: "ca-mo1", Type: "molecule", Status: "open"}, "cache-reconcile")},
		// When the payload cannot be read the loop wakes, as before.
		{"no payload", events.Event{Type: events.BeadUpdated, Subject: "ca-x"}},
		{"garbage payload", events.Event{Type: events.BeadUpdated, Subject: "ca-x", Payload: json.RawMessage(`{"nope":1}`)}},
		{"wrapped session snapshot without id", events.Event{Type: events.BeadUpdated, Payload: json.RawMessage(`{"bead":{"issue_type":"session"}}`)}},
	} {
		if !workflowEventRelevant(tc.evt) {
			t.Errorf("%s: workflowEventRelevant = false, want true", tc.name)
		}
	}
}

func TestWorkflowEventRelevantReadsWrappedBeadPayload(t *testing.T) {
	evt := events.Event{
		Type:    events.BeadUpdated,
		Payload: json.RawMessage(`{"bead":{"id":"ca-s9","issue_type":"session","status":"open"}}`),
	}
	if workflowEventRelevant(evt) {
		t.Fatal("wrapped open session snapshot: workflowEventRelevant = true, want false")
	}
}

// The wait loop lets bookkeeping events pass without waking and still wakes on
// the first work event behind them.
func TestWorkflowServeWaitIgnoresBookkeepingBurstButWakesOnWork(t *testing.T) {
	prevActor := workflowServeSelfActor
	workflowServeSelfActor = func() (string, bool) { return "", false }
	t.Cleanup(func() { workflowServeSelfActor = prevActor })

	eventCh := make(chan workflowWatchResult, 8)
	for i := 0; i < 5; i++ {
		eventCh <- workflowWatchResult{evt: beadEvent(t, events.BeadUpdated, beads.Bead{ID: "ca-s1", Type: session.BeadType, Status: "open"}, "cache-reconcile")}
	}
	woke, err := waitForRelevantWorkflowWake(eventCh, 50*time.Millisecond)
	if err != nil {
		t.Fatalf("wait: %v", err)
	}
	if woke {
		t.Fatal("woke on session bookkeeping events, want the timer sweep")
	}

	eventCh <- workflowWatchResult{evt: beadEvent(t, events.BeadUpdated, beads.Bead{ID: "ca-s1", Type: session.BeadType, Status: "open"}, "cache-reconcile")}
	eventCh <- workflowWatchResult{evt: beadEvent(t, events.BeadClosed, beads.Bead{ID: "ca-t1", Type: "task", Status: "closed"}, "cache-reconcile")}
	woke, err = waitForRelevantWorkflowWake(eventCh, 5*time.Second)
	if err != nil {
		t.Fatalf("wait: %v", err)
	}
	if !woke {
		t.Fatal("did not wake on a task close behind session events")
	}
}
