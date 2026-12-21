package orders

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/honki12345/plasma-city/internal/events"
)

func TestParseEventMatchClause(t *testing.T) {
	cases := []struct {
		in      string
		want    EventMatchClause
		wantErr string
	}{
		{in: "issue_type=gate", want: EventMatchClause{Field: "issue_type", Value: "gate", HasValue: true}},
		{in: "metadata.pc.routed_to", want: EventMatchClause{Field: "metadata.pc.routed_to"}},
		{in: "metadata.pc.kind=workflow", want: EventMatchClause{Field: "metadata.pc.kind", Value: "workflow", HasValue: true}},
		{in: "parent", want: EventMatchClause{Field: "parent"}},
		{in: "title=a=b", want: EventMatchClause{Field: "title", Value: "a=b", HasValue: true}},
		{in: "status=", want: EventMatchClause{Field: "status", Value: "", HasValue: true}},
		{in: "", wantErr: "field is required"},
		{in: "=gate", wantErr: "field is required"},
		{in: "metadata.", wantErr: "metadata key is required"},
		{in: "bead.issue_type=gate", wantErr: "nested fields"},
		{in: "issue type=gate", wantErr: "spaces"},
	}
	for _, tc := range cases {
		got, err := ParseEventMatchClause(tc.in)
		if tc.wantErr != "" {
			if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
				t.Errorf("ParseEventMatchClause(%q) err = %v, want containing %q", tc.in, err, tc.wantErr)
			}
			continue
		}
		if err != nil {
			t.Errorf("ParseEventMatchClause(%q) err = %v", tc.in, err)
			continue
		}
		if got != tc.want {
			t.Errorf("ParseEventMatchClause(%q) = %+v, want %+v", tc.in, got, tc.want)
		}
	}
}

func TestMatchesEventPayload(t *testing.T) {
	gate := `{"id":"ca-1","issue_type":"gate","metadata":{}}`
	task := `{"id":"ca-2","issue_type":"task","metadata":{"witness.patrol":"yes"}}`
	routed := `{"id":"ca-3","issue_type":"task","metadata":{"pc.routed_to":"inbox.witness"}}`
	routedEmpty := `{"id":"ca-4","metadata":{"pc.routed_to":""}}`
	routedNull := `{"id":"ca-5","metadata":{"pc.routed_to":null}}`
	nestedGate := `{"bead":{"id":"ca-6","issue_type":"gate"}}`
	blocked := `{"id":"ca-7","is_blocked":true,"priority":2}`
	cases := []struct {
		name    string
		payload string
		clauses []string
		want    bool
	}{
		{"no clauses keeps every event", task, nil, true},
		{"gate equality hit", gate, []string{"issue_type=gate"}, true},
		{"gate equality miss", task, []string{"issue_type=gate"}, false},
		{"nested bead shape", nestedGate, []string{"issue_type=gate"}, true},
		{"metadata presence hit", routed, []string{"metadata.pc.routed_to"}, true},
		{"metadata presence miss", task, []string{"metadata.pc.routed_to"}, false},
		{"empty string is absent", routedEmpty, []string{"metadata.pc.routed_to"}, false},
		{"null is absent", routedNull, []string{"metadata.pc.routed_to"}, false},
		{"OR across clauses", routed, []string{"issue_type=gate", "metadata.pc.routed_to"}, true},
		{"non-string compares as JSON", blocked, []string{"is_blocked=true"}, true},
		{"number compares as JSON", blocked, []string{"priority=2"}, true},
		{"non-string presence", blocked, []string{"is_blocked"}, true},
		// Fail-open: anything the filter cannot read runs, as before on_match.
		{"empty payload fails open", "", []string{"issue_type=gate"}, true},
		{"invalid JSON fails open", `{"id":`, []string{"issue_type=gate"}, true},
		{"array payload fails open", `[1,2]`, []string{"issue_type=gate"}, true},
		{"null payload fails open", `null`, []string{"issue_type=gate"}, true},
		{"unparseable clause fails open", task, []string{"bead.x=y"}, true},
		{"metadata not an object", `{"metadata":"x"}`, []string{"metadata.pc.routed_to"}, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := matchesEventPayload(json.RawMessage(tc.payload), tc.clauses)
			if got != tc.want {
				t.Errorf("matchesEventPayload(%s, %v) = %v, want %v", tc.payload, tc.clauses, got, tc.want)
			}
		})
	}
}

func TestCheckTriggerEventOnMatch(t *testing.T) {
	tracking := mustMarshalLabels(t, []string{"order-run:human-gate-mail", "order-tracking"})
	ep := newEventsProvider(t, []events.Event{
		{Type: "bead.created", Payload: json.RawMessage(`{"id":"ca-1","issue_type":"task"}`)}, // seq 1
		{Type: "bead.created", Payload: tracking},                                             // seq 2
		{Type: "bead.created", Payload: json.RawMessage(`{"id":"ca-3","issue_type":"task"}`)}, // seq 3
		{Type: "bead.closed", Payload: json.RawMessage(`{"id":"ca-4","issue_type":"gate"}`)},  // seq 4 (other type)
	})
	a := Order{Name: "human-gate-mail", Trigger: "event", On: "bead.created", OnMatch: []string{"issue_type=gate"}}

	got := CheckTrigger(a, time.Time{}, neverRan, ep, nil)
	if got.Due {
		t.Fatalf("Due = true, want false: no gate was created; reason: %s", got.Reason)
	}
	if got.Reason != "event: no matching events (2 bead.created event(s) skipped by on_match)" {
		t.Errorf("Reason = %q", got.Reason)
	}
	if got.ScannedSeq != 3 {
		t.Errorf("ScannedSeq = %d, want 3 (highest bead.created seq read)", got.ScannedSeq)
	}

	// The controller's unarmed mode ignores on_match: historical behavior.
	got = CheckTriggerWithOptions(a, time.Time{}, neverRan, ep, nil, TriggerOptions{IgnoreEventMatch: true})
	if !got.Due || got.Reason != "event: 2 bead.created event(s)" {
		t.Errorf("IgnoreEventMatch: Due=%v Reason=%q, want due with 2 events", got.Due, got.Reason)
	}
	if got.ScannedSeq != 0 {
		t.Errorf("ScannedSeq = %d on a due result, want 0", got.ScannedSeq)
	}
}

func TestCheckTriggerEventOnMatchMixedBatchFires(t *testing.T) {
	ep := newEventsProvider(t, []events.Event{
		{Type: "bead.created", Payload: json.RawMessage(`{"id":"ca-1","issue_type":"task"}`)},
		{Type: "bead.created", Payload: json.RawMessage(`{"id":"ca-2","issue_type":"gate"}`)},
		{Type: "bead.created"}, // no payload: fails open, counts
		{Type: "bead.created", Payload: json.RawMessage(`{"id":"ca-4","issue_type":"task"}`)},
	})
	a := Order{Name: "human-gate-mail", Trigger: "event", On: "bead.created", OnMatch: []string{"issue_type=gate"}}
	got := CheckTrigger(a, time.Time{}, neverRan, ep, nil)
	if !got.Due {
		t.Fatalf("Due = false, want true; reason: %s", got.Reason)
	}
	if got.Reason != "event: 2 bead.created event(s) matching on_match (2 skipped)" {
		t.Errorf("Reason = %q", got.Reason)
	}
}

func TestCheckTriggerEventOnMatchRespectsCursor(t *testing.T) {
	ep := newEventsProvider(t, []events.Event{
		{Type: "bead.updated", Payload: json.RawMessage(`{"id":"ca-1","metadata":{"pc.routed_to":"w"}}`)},
		{Type: "bead.updated", Payload: json.RawMessage(`{"id":"ca-2","metadata":{}}`)},
	})
	a := Order{Name: "nudge-on-route", Trigger: "event", On: "bead.updated", OnMatch: []string{"metadata.pc.routed_to"}}
	got := CheckTrigger(a, time.Time{}, neverRan, ep, func(string) uint64 { return 1 })
	if got.Due {
		t.Fatalf("Due = true, want false: the routed event is behind the cursor; reason: %s", got.Reason)
	}
	if got.ScannedSeq != 2 {
		t.Errorf("ScannedSeq = %d, want 2", got.ScannedSeq)
	}
}

func TestValidateOnMatch(t *testing.T) {
	ok := Order{Name: "o", Trigger: "event", On: "bead.created", Exec: "true", OnMatch: []string{"issue_type=gate", "metadata.pc.routed_to"}}
	if err := Validate(ok); err != nil {
		t.Fatalf("Validate(valid on_match) = %v", err)
	}
	bad := ok
	bad.OnMatch = []string{"bead.issue_type=gate"}
	if err := Validate(bad); err == nil || !strings.Contains(err.Error(), "on_match[0]") {
		t.Errorf("Validate(bad clause) = %v, want on_match[0] error", err)
	}
	cooldown := Order{Name: "o", Trigger: "cooldown", Interval: "1m", Exec: "true", OnMatch: []string{"issue_type=gate"}}
	if err := Validate(cooldown); err == nil || !strings.Contains(err.Error(), "only for event triggers") {
		t.Errorf("Validate(on_match on cooldown) = %v, want event-only error", err)
	}
}

func TestParseOnMatch(t *testing.T) {
	a, err := Parse([]byte(`[order]
trigger = "event"
on = "bead.created"
on_match = ["issue_type=gate"]
exec = "true"
`))
	if err != nil {
		t.Fatal(err)
	}
	if len(a.OnMatch) != 1 || a.OnMatch[0] != "issue_type=gate" {
		t.Errorf("OnMatch = %v", a.OnMatch)
	}
}

func TestApplyOverridesOnMatch(t *testing.T) {
	aa := []Order{{Name: "nudge-on-route", Trigger: "event", On: "bead.updated"}}
	set := []string{"metadata.pc.routed_to"}
	if err := ApplyOverrides(aa, []Override{{Name: "nudge-on-route", OnMatch: &set}}); err != nil {
		t.Fatal(err)
	}
	if len(aa[0].OnMatch) != 1 || aa[0].OnMatch[0] != "metadata.pc.routed_to" {
		t.Fatalf("OnMatch after override = %v", aa[0].OnMatch)
	}
	set[0] = "mutated"
	if aa[0].OnMatch[0] != "metadata.pc.routed_to" {
		t.Errorf("override slice aliased into the order: %v", aa[0].OnMatch)
	}
	clear := []string{}
	if err := ApplyOverrides(aa, []Override{{Name: "nudge-on-route", OnMatch: &clear}}); err != nil {
		t.Fatal(err)
	}
	if len(aa[0].OnMatch) != 0 {
		t.Errorf("empty override should clear on_match, got %v", aa[0].OnMatch)
	}
}
