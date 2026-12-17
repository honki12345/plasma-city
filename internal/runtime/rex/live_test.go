package rex

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/honki12345/plasma-city/internal/runtime"
	"github.com/honki12345/plasma-city/internal/runtime/runtimetest"
)

// LiveEnvVar opts into the live tier: journeys that drive the real Rex server
// on this machine. They create one test session of their own ("PC test
// rex-live-…"), never touch any other session, and close the test session at
// the end even when the journey fails. Like herdr's live tier this is opt-in,
// because a real Rex server is a desktop app that CI does not have.
const LiveEnvVar = "PC_REX_LIVE_TESTS"

func liveSkipReason(short bool, liveTests string, binErr error) string {
	if short {
		return "skipping live Rex test in -short mode"
	}
	if strings.TrimSpace(liveTests) != "1" {
		return "skipping live Rex journey; set " + LiveEnvVar + "=1 to run it against the local Rex server"
	}
	if binErr != nil {
		return "rex CLI not available: " + binErr.Error()
	}
	return ""
}

func TestLiveSkipReason(t *testing.T) {
	if liveSkipReason(false, "1", nil) != "" {
		t.Fatal("opted-in live tier should run")
	}
	if liveSkipReason(true, "1", nil) == "" || liveSkipReason(false, "", nil) == "" || liveSkipReason(false, "1", errors.New("x")) == "" {
		t.Fatal("live tier must skip without opt-in, in -short, or without the CLI")
	}
}

// newLiveProvider returns a provider on the real Rex server, failing (not
// skipping) when the opted-in run cannot reach Rex: an opted-in run that
// silently skips proves nothing.
func newLiveProvider(t *testing.T) *Provider {
	t.Helper()
	bin := strings.TrimSpace(os.Getenv(BinEnvVar))
	if bin == "" {
		bin = DefaultBin
	}
	_, binErr := os.Stat(bin)
	if reason := liveSkipReason(testing.Short(), os.Getenv(LiveEnvVar), binErr); reason != "" {
		t.Skip(reason)
	}
	return newLiveProviderGated(t)
}

// newLiveProviderGated is newLiveProvider for a journey that has its own
// opt-in gate (PC_LIVE_PI): it fails when Rex is not reachable.
func newLiveProviderGated(t *testing.T) *Provider {
	t.Helper()
	bin := strings.TrimSpace(os.Getenv(BinEnvVar))
	if bin == "" {
		bin = DefaultBin
	}
	city := fmt.Sprintf("rex-live-%d", time.Now().UnixNano())
	p := New(Config{CityName: city, StateDir: t.TempDir(), CityRoot: t.TempDir(), Bin: bin, LabelPrefix: testLabelPrefix})
	if err := p.ConfigureServer(); err != nil {
		t.Fatalf("opted into live Rex tests but the Rex server is not reachable: %v", err)
	}
	t.Cleanup(func() { closeLiveSession(t, p) })
	return p
}

// closeLiveSession stops every session the journey started and closes the
// journey's own Rex session — by its recorded ID only.
func closeLiveSession(t *testing.T, p *Provider) {
	t.Helper()
	if bs, err := p.allBindings(); err == nil {
		for _, b := range bs {
			if err := p.Stop(b.Name); err != nil {
				t.Errorf("cleanup Stop(%s): %v", b.Name, err)
			}
		}
	}
	rec, ok, err := p.loadSessionRecord()
	if err != nil || !ok {
		return
	}
	if err := p.TeardownServer(); err != nil {
		t.Errorf("cleanup teardown: %v", err)
	}
	ctx := context.Background()
	sessions, err := p.api.listSessions(ctx)
	if err != nil {
		t.Errorf("cleanup list: %v", err)
		return
	}
	for _, s := range sessions {
		if s.SessionID == rec.SessionID {
			// Teardown leaves a session with blocks in it; this is a test
			// session, so close it outright.
			if err := p.api.killSession(ctx, rec.SessionID); err != nil && !isNotFound(err) {
				t.Errorf("cleanup kill %s: %v", rec.SessionID, err)
			}
		}
	}
	sessions, _ = p.api.listSessions(ctx)
	for _, s := range sessions {
		if s.SessionID == rec.SessionID {
			t.Errorf("live test session %s (%q) is still open after cleanup", s.SessionID, s.Label)
		}
	}
}

// livePoll waits for cond at the real Rex boundary, which has no completion
// signal for "the shell printed it": a bounded ticker that reports the last
// observation instead of a bare timeout.
func livePoll(t *testing.T, what string, bound time.Duration, cond func() (bool, string)) {
	t.Helper()
	tick := time.NewTicker(100 * time.Millisecond)
	defer tick.Stop()
	deadline := time.After(bound)
	for {
		ok, obs := cond()
		if ok {
			return
		}
		select {
		case <-tick.C:
		case <-deadline:
			t.Fatalf("%s did not happen within %v; last observed: %s", what, bound, obs)
		}
	}
}

// TestLiveRexConformance runs the shared runtime.Provider conformance suite
// against the real Rex server. Every case gets its own provider (its own city
// session), and each case's cleanup closes that session.
func TestLiveRexConformance(t *testing.T) {
	newLiveProvider(t) // gate + reachability check
	var counter int64
	var mu sync.Mutex
	runtimetest.RunProviderTests(t, func(ct *testing.T) (runtime.Provider, runtime.Config, string) {
		p := newLiveProvider(ct)
		mu.Lock()
		counter++
		n := counter
		mu.Unlock()
		return p, runtime.Config{WorkDir: ct.TempDir(), Command: "/bin/sh"}, fmt.Sprintf("rex-live-conf-%d", n)
	})
}

// TestLiveRexJourney drives the real Rex server: start a /bin/sh agent in a
// fresh city session, send text, read the screen, report OSC 7501 status from
// the program itself, interrupt, stop, and close the session.
func TestLiveRexJourney(t *testing.T) {
	p := newLiveProvider(t)
	ctx := context.Background()
	work := t.TempDir()
	const name = "live__shell"
	cfg := runtime.Config{
		WorkDir: work,
		Command: "/bin/sh",
		Env: map[string]string{
			"PS1":               "pc$ ",
			"PC_LIVE_MARKER":    "rex-live-marker",
			"ANTHROPIC_API_KEY": "sk-live-test-not-a-real-key",
		},
	}
	if err := p.Start(ctx, name, cfg); err != nil {
		t.Fatalf("Start: %v", err)
	}
	rec, ok, err := p.loadSessionRecord()
	if err != nil || !ok {
		t.Fatalf("no Rex session recorded: %v", err)
	}
	t.Logf("live Rex session %s (%q)", rec.SessionID, rec.Label)
	if !p.IsRunning(name) {
		t.Fatal("IsRunning = false after Start")
	}
	if names, err := p.ListRunning("live__"); err != nil || len(names) != 1 || names[0] != name {
		t.Fatalf("ListRunning = %v, %v", names, err)
	}
	if !p.ProcessAlive(name, []string{"sh", "bash"}) {
		t.Fatal("ProcessAlive(sh) = false")
	}
	if err := p.Start(ctx, name, cfg); !errors.Is(err, runtime.ErrSessionExists) {
		t.Fatalf("duplicate Start = %v", err)
	}

	// Send text and read the screen back.
	if err := p.Nudge(name, runtime.TextContent(`echo "hello-$PC_LIVE_MARKER from $(pwd)"`)); err != nil {
		t.Fatalf("Nudge: %v", err)
	}
	livePoll(t, "echo output on screen", 10*time.Second, func() (bool, string) {
		out, err := p.Peek(name, 20)
		return err == nil && strings.Contains(out, "hello-rex-live-marker from "), out
	})

	// The secret reached the program's environment, but not Rex's layout.
	if err := p.Nudge(name, runtime.TextContent(`printf 'key-len=%s\n' "${#ANTHROPIC_API_KEY}"`)); err != nil {
		t.Fatal(err)
	}
	livePoll(t, "secret env present in the program", 10*time.Second, func() (bool, string) {
		out, _ := p.Peek(name, 20)
		return strings.Contains(out, "key-len=27"), out
	})

	// OSC 7501: the program reports its own status; idle detection reads it.
	report := func(state string) {
		t.Helper()
		cmd := fmt.Sprintf(`printf '\033]7501;state=%s:app=pclive\033\\'`, state)
		if err := p.Nudge(name, runtime.TextContent(cmd)); err != nil {
			t.Fatalf("Nudge(report %s): %v", state, err)
		}
	}
	report("working")
	livePoll(t, "working status read as busy", 10*time.Second, func() (bool, string) {
		idle, err := p.SnapshotIdle(name)
		return err == nil && !idle, fmt.Sprintf("idle=%v err=%v", idle, err)
	})
	if ts, err := p.GetLastActivity(name); err != nil || time.Since(ts) > 5*time.Second {
		t.Fatalf("GetLastActivity while working = %v, %v", ts, err)
	}
	report("idle")
	livePoll(t, "idle status read as idle", 10*time.Second, func() (bool, string) {
		idle, err := p.SnapshotIdle(name)
		return err == nil && idle, fmt.Sprintf("idle=%v err=%v", idle, err)
	})
	if err := p.WaitForIdle(ctx, name, 5*time.Second); err != nil {
		t.Fatalf("WaitForIdle on an idle report: %v", err)
	}
	report("blocked")
	livePoll(t, "blocked status refuses nudges", 10*time.Second, func() (bool, string) {
		err := p.Nudge(name, runtime.TextContent("echo should-not-arrive"))
		return errors.Is(err, runtime.ErrPendingInteraction), fmt.Sprintf("%v", err)
	})
	// Nudge refuses while blocked, so the program's next report goes in as raw
	// keystrokes (what a human answering the prompt would do). A plain shell
	// emits no OSC 133 prompt mark, so Rex keeps the blocked record until the
	// program replaces it.
	if err := p.SendKeys(name, `printf '\033]7501;state=idle:app=pclive\033\\'`, "Enter"); err != nil {
		t.Fatal(err)
	}
	livePoll(t, "status back to idle", 10*time.Second, func() (bool, string) {
		idle, err := p.SnapshotIdle(name)
		return err == nil && idle, fmt.Sprintf("idle=%v err=%v", idle, err)
	})

	// Interrupt a long-running command.
	if err := p.Nudge(name, runtime.TextContent("sleep 60")); err != nil {
		t.Fatal(err)
	}
	livePoll(t, "sleep in the foreground", 10*time.Second, func() (bool, string) {
		return p.ProcessAlive(name, []string{"sleep"}), "sleep not seen"
	})
	if err := p.Interrupt(name); err != nil {
		t.Fatal(err)
	}
	livePoll(t, "sleep interrupted", 10*time.Second, func() (bool, string) {
		return !p.ProcessAlive(name, []string{"sleep"}), "sleep still running"
	})

	// Metadata round trip and scrollback clear.
	if err := p.SetMeta(name, "k", "v"); err != nil {
		t.Fatal(err)
	}
	if v, _ := p.GetMeta(name, "k"); v != "v" {
		t.Fatalf("GetMeta = %q", v)
	}
	if err := p.ClearScrollback(name); err != nil {
		t.Fatal(err)
	}

	// Relaunch in the same tab.
	old, _, _ := p.loadBinding(name)
	if err := p.Relaunch(ctx, name, cfg); err != nil {
		t.Fatalf("Relaunch: %v", err)
	}
	nb, _, _ := p.loadBinding(name)
	if nb.BlockID == old.BlockID || nb.WindowID != old.WindowID {
		t.Fatalf("Relaunch did not replace the block in the same tab: %+v -> %+v", old, nb)
	}
	if !p.IsRunning(name) {
		t.Fatal("not running after Relaunch")
	}

	// Exit: the block stays for diagnosis but no longer counts as running.
	if err := p.Nudge(name, runtime.TextContent("exit 4")); err != nil {
		t.Fatal(err)
	}
	livePoll(t, "program exit observed", 10*time.Second, func() (bool, string) {
		return !p.IsRunning(name), "still running"
	})
	if dead, err := p.IsDeadRuntimeSession(name); err != nil || !dead {
		t.Fatalf("IsDeadRuntimeSession = %v, %v", dead, err)
	}

	if err := p.Stop(name); err != nil {
		t.Fatalf("Stop: %v", err)
	}
	if p.IsRunning(name) {
		t.Fatal("IsRunning after Stop")
	}
	if err := p.TeardownServer(); err != nil {
		t.Fatalf("TeardownServer: %v", err)
	}
	sessions, err := p.api.listSessions(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range sessions {
		if s.SessionID == rec.SessionID {
			t.Fatalf("city session %s still open after the last agent stopped and teardown ran", rec.SessionID)
		}
	}
}
