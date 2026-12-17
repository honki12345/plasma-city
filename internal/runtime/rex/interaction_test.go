package rex

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/honki12345/plasma-city/internal/runtime"
)

func withFastRespond(t *testing.T, timeout time.Duration) {
	t.Helper()
	pi, pt, pc, pd := respondVerifyInterval, respondVerifyTimeout, respondCursorWait, nudgeSubmitDelay
	respondVerifyInterval, respondVerifyTimeout, respondCursorWait, nudgeSubmitDelay = 5*time.Millisecond, timeout, 200*time.Millisecond, time.Millisecond
	t.Cleanup(func() {
		respondVerifyInterval, respondVerifyTimeout, respondCursorWait, nudgeSubmitDelay = pi, pt, pc, pd
	})
}

// piTrustOptions is Pi 1.10's project-trust selector, as captured from a real
// Rex tab.
var piTrustOptions = []string{
	"Trust",
	"Trust parent folder (/private/tmp)",
	"Trust (this session only)",
	"Do not trust",
	"Do not trust (this session only)",
}

// piSelectorScreen draws a Pi selector with the cursor on option cursor.
func piSelectorScreen(title string, options []string, cursor int) string {
	var b strings.Builder
	b.WriteString(strings.Repeat("─", 80) + "\n\n " + title + "\n\n")
	for i, o := range options {
		if i == cursor {
			b.WriteString(" → " + o + "\n")
		} else {
			b.WriteString("   " + o + "\n")
		}
	}
	b.WriteString("\n ↑↓ navigate  enter select  escape/ctrl+c cancel\n" + strings.Repeat("─", 80))
	return b.String()
}

// piSelector makes the fake program behave like a Pi selector: Up/Down move
// the cursor (redrawn), Enter closes it, recording the chosen label.
func piSelector(srv *fakeRex, b binding, title, kind string, options []string) *string {
	chosen := new(string)
	cursor := 0
	srv.setScreen(b.SessionID, b.BlockID, piSelectorScreen(title, options, cursor))
	srv.setBlocked(b.SessionID, b.BlockID, kind, title)
	srv.mu.Lock()
	srv.onInput = func(fb *fakeBlock, ev string) {
		switch ev {
		case "key:arrow_down/":
			cursor = min(cursor+1, len(options)-1)
		case "key:arrow_up/":
			cursor = max(cursor-1, 0)
		case "key:enter/":
			*chosen = options[cursor]
			fb.screen = []string{strings.Repeat("─", 80), "", strings.Repeat("─", 80), "/private/tmp/x"}
			fb.status = nil
			return
		default:
			return
		}
		fb.screen = strings.Split(piSelectorScreen(title, options, cursor), "\n")
	}
	srv.mu.Unlock()
	return chosen
}

func TestParseSelectorPiTrust(t *testing.T) {
	m := parseSelector(piSelectorScreen("Trust project folder?", piTrustOptions, 1))
	if m == nil || m.Cursor != 1 || strings.Join(m.Options, "|") != strings.Join(piTrustOptions, "|") {
		t.Fatalf("parseSelector = %+v", m)
	}
	// A selector that has scrolled up (more text under its hint) is history.
	if parseSelector(piSelectorScreen("x", piTrustOptions, 0)+"\n> later prompt text") != nil {
		t.Fatal("a selector above later output must not count")
	}
	if parseSelector("plain output\n> ") != nil {
		t.Fatal("no selector on a plain screen")
	}
}

func TestPendingNoneWhenIdle(t *testing.T) {
	p, srv := newTestProvider(t)
	b := mustStart(t, p, "a", runtime.Config{})
	srv.setStatus(b.SessionID, b.BlockID, "idle")
	if got, err := p.Pending("a"); err != nil || got != nil {
		t.Fatalf("Pending = %+v, %v; want nil, nil", got, err)
	}
}

func TestPendingGoneAndUnavailable(t *testing.T) {
	p, srv := newTestProvider(t)
	if _, err := p.Pending("nobody"); !errors.Is(err, runtime.ErrSessionNotFound) {
		t.Fatalf("Pending(unknown) err = %v", err)
	}
	mustStart(t, p, "a", runtime.Config{})
	srv.setDown(true)
	if _, err := p.Pending("a"); !errors.Is(err, runtime.ErrRuntimeUnavailable) {
		t.Fatalf("Pending with Rex down err = %v", err)
	}
}

func TestPendingPiTrustPrompt(t *testing.T) {
	p, srv := newTestProvider(t)
	b := mustStart(t, p, "a", runtime.Config{})
	piSelector(srv, b, "Trust project folder?", "permission", piTrustOptions)
	got, err := p.Pending("a")
	if err != nil || got == nil {
		t.Fatalf("Pending = %+v, %v", got, err)
	}
	if got.Kind != "approval" || got.Prompt != "Trust project folder?" || got.Metadata["source"] != "program_status" ||
		got.Metadata["input"] != "select" || len(got.Options) != 5 {
		t.Fatalf("Pending = %+v", got)
	}
}

// A report from a program that is no longer in the foreground is stale.
func TestPendingIgnoresStaleReport(t *testing.T) {
	p, srv := newTestProvider(t)
	b := mustStart(t, p, "a", runtime.Config{})
	srv.setBlocked(b.SessionID, b.BlockID, "permission", "old")
	srv.withBlock(b.SessionID, b.BlockID, func(fb *fakeBlock) { fb.status[0].Owner = &statusOwner{PID: fb.pid + 99, Name: "pi"} })
	if got, err := p.Pending("a"); err != nil || got != nil {
		t.Fatalf("Pending = %+v, %v; want nil", got, err)
	}
}

// With no report, a selector on screen is still a pending question.
func TestPendingScreenFallback(t *testing.T) {
	p, srv := newTestProvider(t)
	b := mustStart(t, p, "a", runtime.Config{})
	srv.setScreen(b.SessionID, b.BlockID, piSelectorScreen("Stored Search Results", []string{"[a1] x", "[b2] y"}, 0))
	got, err := p.Pending("a")
	if err != nil || got == nil || got.Kind != "question" || got.Metadata["source"] != "screen" || len(got.Options) != 2 {
		t.Fatalf("Pending = %+v, %v", got, err)
	}
}

func TestRespondPicksByLabel(t *testing.T) {
	withFastRespond(t, 500*time.Millisecond)
	for _, tc := range []struct {
		action, text, want string
	}{
		{"approve", "", "Trust (this session only)"},
		{"deny", "", "Do not trust (this session only)"},
		{"select", "Trust parent folder (/private/tmp)", "Trust parent folder (/private/tmp)"},
	} {
		t.Run(tc.action, func(t *testing.T) {
			p, srv := newTestProvider(t)
			b := mustStart(t, p, "a", runtime.Config{})
			chosen := piSelector(srv, b, "Trust project folder?", "permission", piTrustOptions)
			pending, _ := p.Pending("a")
			if err := p.Respond("a", runtime.InteractionResponse{Action: tc.action, Text: tc.text, RequestID: pending.RequestID}); err != nil {
				t.Fatalf("Respond: %v", err)
			}
			if *chosen != tc.want {
				t.Fatalf("chose %q, want %q", *chosen, tc.want)
			}
			if after, _ := p.Pending("a"); after != nil {
				t.Fatalf("still pending: %+v", after)
			}
		})
	}
}

func TestRespondConfirmYesNo(t *testing.T) {
	withFastRespond(t, 500*time.Millisecond)
	p, srv := newTestProvider(t)
	b := mustStart(t, p, "a", runtime.Config{})
	chosen := piSelector(srv, b, "Delete branch?", "permission", []string{"Yes", "No"})
	if err := p.Respond("a", runtime.InteractionResponse{Action: "deny"}); err != nil {
		t.Fatal(err)
	}
	if *chosen != "No" {
		t.Fatalf("deny chose %q", *chosen)
	}
}

func TestRespondUnknownOptionSendsNothing(t *testing.T) {
	withFastRespond(t, 50*time.Millisecond)
	p, srv := newTestProvider(t)
	b := mustStart(t, p, "a", runtime.Config{})
	piSelector(srv, b, "Pick", "question", []string{"red", "blue"})
	before := len(srv.blockEvents(b.SessionID, b.BlockID))
	for _, r := range []runtime.InteractionResponse{{Action: "select", Text: "green"}, {Action: "approve"}, {Action: "wat"}} {
		if err := p.Respond("a", r); !errors.Is(err, runtime.ErrInteractionActionUnavailable) {
			t.Fatalf("Respond(%+v) err = %v", r, err)
		}
	}
	if after := srv.blockEvents(b.SessionID, b.BlockID); len(after) != before {
		t.Fatalf("sent input without a matching option: %v", after[before:])
	}
}

func TestRespondRejectsChangedRequest(t *testing.T) {
	withFastRespond(t, 50*time.Millisecond)
	p, srv := newTestProvider(t)
	b := mustStart(t, p, "a", runtime.Config{})
	piSelector(srv, b, "Trust project folder?", "permission", piTrustOptions)
	before := len(srv.blockEvents(b.SessionID, b.BlockID))
	err := p.Respond("a", runtime.InteractionResponse{Action: "approve", RequestID: "rex-other"})
	if err == nil || !strings.Contains(err.Error(), "changed") {
		t.Fatalf("err = %v", err)
	}
	if after := srv.blockEvents(b.SessionID, b.BlockID); len(after) != before {
		t.Fatalf("typed into a dialog it was not asked about: %v", after[before:])
	}
}

func TestRespondNothingPendingIsNoop(t *testing.T) {
	p, srv := newTestProvider(t)
	b := mustStart(t, p, "a", runtime.Config{})
	before := len(srv.blockEvents(b.SessionID, b.BlockID))
	if err := p.Respond("a", runtime.InteractionResponse{Action: "approve"}); err != nil {
		t.Fatal(err)
	}
	if after := srv.blockEvents(b.SessionID, b.BlockID); len(after) != before {
		t.Fatalf("sent input with nothing pending: %v", after[before:])
	}
}

func TestRespondReportsADialogThatNeverCloses(t *testing.T) {
	withFastRespond(t, 60*time.Millisecond)
	p, srv := newTestProvider(t)
	b := mustStart(t, p, "a", runtime.Config{})
	piSelector(srv, b, "Pick", "question", []string{"red", "blue"})
	srv.mu.Lock()
	prev := srv.onInput
	srv.onInput = func(fb *fakeBlock, ev string) {
		if ev != "key:enter/" {
			prev(fb, ev)
		}
	}
	srv.mu.Unlock()
	err := p.Respond("a", runtime.InteractionResponse{Action: "select", Text: "red"})
	if err == nil || !strings.Contains(err.Error(), "did not close") {
		t.Fatalf("err = %v", err)
	}
	enters := 0
	for _, ev := range srv.blockEvents(b.SessionID, b.BlockID) {
		if ev == "key:enter/" {
			enters++
		}
	}
	if enters != 1 {
		t.Fatalf("pressed Enter %d times, want 1 (never re-send)", enters)
	}
}

func TestRespondTextInput(t *testing.T) {
	withFastRespond(t, 500*time.Millisecond)
	p, srv := newTestProvider(t)
	b := mustStart(t, p, "a", runtime.Config{})
	srv.setScreen(b.SessionID, b.BlockID, " Branch name?\n > ")
	srv.setBlocked(b.SessionID, b.BlockID, "question", "Branch name?")
	srv.mu.Lock()
	srv.onInput = func(fb *fakeBlock, ev string) {
		if ev == "key:enter/" {
			fb.status = nil
		}
	}
	srv.mu.Unlock()
	pending, _ := p.Pending("a")
	if pending == nil || pending.Metadata["input"] != "text" {
		t.Fatalf("Pending = %+v", pending)
	}
	if err := p.Respond("a", runtime.InteractionResponse{Action: "approve"}); !errors.Is(err, runtime.ErrInteractionActionUnavailable) {
		t.Fatalf("a text input without text: %v", err)
	}
	if err := p.Respond("a", runtime.InteractionResponse{Action: "text", Text: "main"}); err != nil {
		t.Fatal(err)
	}
	if ev := strings.Join(srv.blockEvents(b.SessionID, b.BlockID), ","); !strings.Contains(ev, "paste:main,key:enter/") {
		t.Fatalf("events = %s", ev)
	}
}

func TestRespondAuthIsNeverTyped(t *testing.T) {
	p, srv := newTestProvider(t)
	b := mustStart(t, p, "a", runtime.Config{})
	srv.setBlocked(b.SessionID, b.BlockID, "auth", "Log in to abbado")
	before := len(srv.blockEvents(b.SessionID, b.BlockID))
	if err := p.Respond("a", runtime.InteractionResponse{Action: "text", Text: "secret"}); !errors.Is(err, runtime.ErrInteractionActionUnavailable) {
		t.Fatalf("err = %v", err)
	}
	if after := srv.blockEvents(b.SessionID, b.BlockID); len(after) != before {
		t.Fatalf("credentials typed: %v", after[before:])
	}
}

func TestNudgeRefusesASelectorOnScreen(t *testing.T) {
	p, srv := newTestProvider(t)
	b := mustStart(t, p, "a", runtime.Config{})
	srv.setScreen(b.SessionID, b.BlockID, piSelectorScreen("Pick", []string{"red", "blue"}, 0))
	before := len(srv.blockEvents(b.SessionID, b.BlockID))
	if err := p.Nudge("a", runtime.TextContent("hello")); !errors.Is(err, runtime.ErrPendingInteraction) {
		t.Fatalf("Nudge err = %v", err)
	}
	if after := srv.blockEvents(b.SessionID, b.BlockID); len(after) != before {
		t.Fatalf("typed into the selector: %v", after[before:])
	}
}
