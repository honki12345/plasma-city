package main

import (
	"github.com/honki12345/plasma-city/internal/beads"
	"github.com/honki12345/plasma-city/internal/events"
	"github.com/honki12345/plasma-city/internal/session"
)

// workflowWakeInertTypes are the bead types whose create/update events can
// never make control work ready, so they need not wake the control
// dispatcher's --follow loop.
//
// Both are bookkeeping records (beads.readyExcludeTypes documents them as never
// actionable Ready work): a session bead is the runtime-continuity projection
// of a live session, and a startup-health episode is a per-session-name
// bookkeeping row. On a working city session beads alone account for about a
// third of all bead.* events — mostly heartbeat-style updates re-emitted by the
// controller's cache reconciler — and each one woke the loop for a full ready
// re-scan that could not find anything new.
//
// The list is deliberately narrow. Mail (message), gates, molecules, steps and
// convoys are also ready-excluded, but each can take part in a workflow's wait
// semantics, so their events keep waking the loop.
var workflowWakeInertTypes = map[string]bool{
	session.BeadType:                 true,
	session.StartupHealthEpisodeType: true,
}

// workflowEventInertTrackingRecord reports whether evt is a create/update of a
// bookkeeping bead that is still open, which cannot change what the control
// dispatcher's ready scan returns:
//
//   - the bead itself is a never-actionable type, so it never enters the queue;
//   - a dependent becomes ready only when its blocker CLOSES, and this bead is
//     not closed.
//
// Anything else is relevant: every bead.closed (a close may unblock work), a
// snapshot that reports status closed (a post-close metadata change can alter
// the closed blocker's work outcome), and any payload that does not decode to a
// bead — when in doubt the loop wakes, exactly as before. The actor is not
// consulted, so cache-reconcile emissions of every other bead still wake it.
func workflowEventInertTrackingRecord(evt events.Event) bool {
	if evt.Type != events.BeadCreated && evt.Type != events.BeadUpdated {
		return false
	}
	bead, ok := beads.DecodeBeadEventPayload(evt.Payload)
	if !ok {
		return false
	}
	if bead.Status == "closed" {
		return false
	}
	return workflowWakeInertTypes[bead.Type]
}
