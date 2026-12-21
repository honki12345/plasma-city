package rex

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/honki12345/plasma-city/internal/runtime"
)

func TestMain(m *testing.M) {
	// The fake Rex applies a paste at once; the real gap only matters to a TUI.
	nudgeSubmitDelay = 0
	idlePollInterval = 5 * time.Millisecond
	lateDialogSettle = 20 * time.Millisecond
	lateDialogWait = 200 * time.Millisecond
	os.Exit(m.Run())
}

func newTestProvider(t *testing.T) (*Provider, *fakeRex) {
	t.Helper()
	srv := newFakeRex()
	return New(Config{CityName: "test-city", StateDir: t.TempDir(), caller: srv}), srv
}

func mustStart(t *testing.T, p *Provider, name string, cfg runtime.Config) binding {
	t.Helper()
	if cfg.WorkDir == "" {
		cfg.WorkDir = t.TempDir()
	}
	if err := p.Start(context.Background(), name, cfg); err != nil {
		t.Fatalf("Start(%s): %v", name, err)
	}
	b, ok, err := p.loadBinding(name)
	if err != nil || !ok {
		t.Fatalf("binding for %s: ok=%v err=%v", name, ok, err)
	}
	return b
}

func TestStartRefusesWhenRexServerIsDown(t *testing.T) {
	p, srv := newTestProvider(t)
	srv.setDown(true)
	marker := filepath.Join(t.TempDir(), "pre_start_ran")
	err := p.Start(context.Background(), "a", runtime.Config{
		WorkDir:  t.TempDir(),
		PreStart: []string{"touch " + marker},
	})
	if !errors.Is(err, ErrServerUnavailable) {
		t.Fatalf("Start with server down = %v, want ErrServerUnavailable", err)
	}
	if _, statErr := os.Stat(marker); statErr == nil {
		t.Fatal("pre_start ran although Rex was down; Start must refuse before any side effect")
	}
	for _, c := range srv.callLog() {
		if strings.HasPrefix(c, "session.create") || strings.HasPrefix(c, "session.new_window") {
			t.Fatalf("Start issued %s with the server down", c)
		}
	}
	srv.setDown(false)
	if srv.sessionCount() != 0 {
		t.Fatalf("sessions after refused start = %d, want 0", srv.sessionCount())
	}
}

func TestOneRexSessionPerCityOneTabPerAgent(t *testing.T) {
	p, srv := newTestProvider(t)
	a := mustStart(t, p, "city__a", runtime.Config{})
	b := mustStart(t, p, "city__b", runtime.Config{Env: map[string]string{"PC_ALIAS": "worker-b"}})
	if a.SessionID != b.SessionID {
		t.Fatalf("agents landed in different Rex sessions: %s vs %s", a.SessionID, b.SessionID)
	}
	if a.WindowID == b.WindowID {
		t.Fatal("agents share a window; each agent must get its own tab")
	}
	srv.mu.Lock()
	label := srv.sessions[a.SessionID].label
	blkLabel := srv.sessions[b.SessionID].blocks[b.BlockID].label
	srv.mu.Unlock()
	if label != "PC test-city" {
		t.Fatalf("session label = %q, want %q", label, "PC test-city")
	}
	if blkLabel != "worker-b" {
		t.Fatalf("tab label = %q, want the alias", blkLabel)
	}
}

func TestForeignSessionsAreNeverTouched(t *testing.T) {
	p, srv := newTestProvider(t)
	foreign := srv.addForeignSession("sparkling-brook")
	// A foreign session carrying our label must not be adopted either.
	impostor := srv.addForeignSession("PC test-city")
	mustStart(t, p, "x", runtime.Config{})
	_ = p.Nudge("x", runtime.TextContent("hi"))
	_, _ = p.Peek("x", 5)
	_ = p.SendKeys("x", "Enter")
	_ = p.Interrupt("x")
	if err := p.Stop("x"); err != nil {
		t.Fatal(err)
	}
	if err := p.TeardownServer(); err != nil {
		t.Fatal(err)
	}
	if _, err := p.ListRunning(""); err != nil {
		t.Fatal(err)
	}
	srv.mu.Lock()
	defer srv.mu.Unlock()
	for _, id := range []string{foreign, impostor} {
		s := srv.sessions[id]
		if s == nil || len(s.blocks) != 1 {
			t.Fatalf("foreign session %s was changed", id)
		}
		for _, blk := range s.blocks {
			if len(blk.events) != 0 {
				t.Fatalf("foreign block received input: %v", blk.events)
			}
		}
	}
	for _, c := range srv.calls {
		if strings.Contains(c, foreign) || strings.Contains(c, impostor) {
			t.Fatalf("provider addressed a foreign session: %s", c)
		}
	}
}

func TestTeardownClosesOnlyAnEmptyOwnSession(t *testing.T) {
	p, srv := newTestProvider(t)
	srv.addForeignSession("mine")
	mustStart(t, p, "a", runtime.Config{})
	if err := p.TeardownServer(); err != nil {
		t.Fatal(err)
	}
	if srv.sessionCount() != 2 {
		t.Fatalf("teardown closed a session that still had a block: %d sessions", srv.sessionCount())
	}
	if err := p.Stop("a"); err != nil {
		t.Fatal(err)
	}
	if err := p.TeardownServer(); err != nil {
		t.Fatal(err)
	}
	if srv.sessionCount() != 1 {
		t.Fatalf("sessions after teardown = %d, want only the foreign one", srv.sessionCount())
	}
	if _, ok, _ := p.loadSessionRecord(); ok {
		t.Fatal("session record survived teardown")
	}
}

func TestExitedProgramIsNotRunningAndIsReclaimedOnStart(t *testing.T) {
	p, srv := newTestProvider(t)
	b := mustStart(t, p, "a", runtime.Config{})
	if err := p.Nudge("a", runtime.TextContent("exit 3")); err != nil {
		t.Fatal(err)
	}
	if p.IsRunning("a") {
		t.Fatal("IsRunning = true after the program exited")
	}
	dead, err := p.IsDeadRuntimeSession("a")
	if err != nil || !dead {
		t.Fatalf("IsDeadRuntimeSession = %v, %v; want true, nil", dead, err)
	}
	if names, _ := p.ListRunning(""); len(names) != 0 {
		t.Fatalf("ListRunning lists an exited session: %v", names)
	}
	// The kept-open block still shows the last screen for diagnosis.
	if out, err := p.Peek("a", 10); err != nil || !strings.Contains(out, "exit 3") {
		t.Fatalf("Peek after exit = %q, %v", out, err)
	}
	nb := mustStart(t, p, "a", runtime.Config{})
	if nb.BlockID == b.BlockID {
		t.Fatal("restart reused the exited block")
	}
	if srv.block(b.SessionID, b.BlockID) != nil {
		t.Fatal("exited block was not closed on restart")
	}
}

func TestStartDetectsDeathDuringStartup(t *testing.T) {
	p, srv := newTestProvider(t)
	cfg := runtime.Config{WorkDir: t.TempDir()}
	// Launch, then make the program exit before the post-launch check runs:
	// the shape of an agent binary that dies at once.
	if err := p.Start(context.Background(), "a", cfg); err != nil {
		t.Fatal(err)
	}
	b, _, _ := p.loadBinding("a")
	srv.withBlock(b.SessionID, b.BlockID, func(fb *fakeBlock) { fb.exit = &exitInfo{ExitCode: 127} })
	err := p.afterLaunch(context.Background(), "a", cfg, b)
	if !errors.Is(err, runtime.ErrSessionDiedDuringStartup) {
		t.Fatalf("afterLaunch on a dead block = %v, want ErrSessionDiedDuringStartup", err)
	}
	if _, ok, _ := p.loadBinding("a"); ok {
		t.Fatal("binding of a session that died during startup survived")
	}
	if srv.block(b.SessionID, b.BlockID) != nil {
		t.Fatal("block of a session that died during startup was left open")
	}
}

func TestDuplicateStartAndConcurrentNameSafety(t *testing.T) {
	p, _ := newTestProvider(t)
	mustStart(t, p, "a", runtime.Config{})
	if err := p.Start(context.Background(), "a", runtime.Config{WorkDir: t.TempDir()}); !errors.Is(err, runtime.ErrSessionExists) {
		t.Fatalf("duplicate Start = %v, want ErrSessionExists", err)
	}
}

func TestStopWhileServerDownKeepsBindingForRetry(t *testing.T) {
	p, srv := newTestProvider(t)
	b := mustStart(t, p, "a", runtime.Config{})
	srv.setDown(true)
	if err := p.Stop("a"); !errors.Is(err, ErrServerUnavailable) {
		t.Fatalf("Stop with server down = %v, want ErrServerUnavailable", err)
	}
	srv.setDown(false)
	if _, ok, _ := p.loadBinding("a"); !ok {
		t.Fatal("binding dropped although the block could not be closed")
	}
	if err := p.Stop("a"); err != nil {
		t.Fatal(err)
	}
	if srv.block(b.SessionID, b.BlockID) != nil {
		t.Fatal("block still open after retried Stop")
	}
}

func TestListRunningReportsUnavailableInsteadOfEmpty(t *testing.T) {
	p, srv := newTestProvider(t)
	mustStart(t, p, "a", runtime.Config{})
	srv.setDown(true)
	names, err := p.ListRunning("")
	if !errors.Is(err, runtime.ErrRuntimeUnavailable) {
		t.Fatalf("ListRunning with server down = %v, %v; want ErrRuntimeUnavailable", names, err)
	}
}

func TestSessionClosedByUserIsRecreated(t *testing.T) {
	p, srv := newTestProvider(t)
	a := mustStart(t, p, "a", runtime.Config{})
	if err := srv.killSession(context.Background(), a.SessionID); err != nil {
		t.Fatal(err)
	}
	if p.IsRunning("a") {
		t.Fatal("IsRunning = true after the user closed the Rex session")
	}
	b := mustStart(t, p, "b", runtime.Config{})
	if b.SessionID == a.SessionID {
		t.Fatal("provider reused a closed session ID")
	}
}

func TestNudgePastesThenSubmitsAndRefusesWhenBlocked(t *testing.T) {
	p, srv := newTestProvider(t)
	b := mustStart(t, p, "a", runtime.Config{})
	if err := p.Nudge("a", runtime.TextContent("line one\nline two")); err != nil {
		t.Fatal(err)
	}
	blk := srv.block(b.SessionID, b.BlockID)
	srv.mu.Lock()
	events := append([]string(nil), blk.events...)
	srv.mu.Unlock()
	if len(events) != 2 || events[0] != "paste:line one\nline two" || events[1] != "key:enter/" {
		t.Fatalf("nudge events = %q; want one paste then Enter", events)
	}
	srv.setStatus(b.SessionID, b.BlockID, "blocked")
	if err := p.Nudge("a", runtime.TextContent("yes")); !errors.Is(err, runtime.ErrPendingInteraction) {
		t.Fatalf("Nudge on a blocked program = %v, want ErrPendingInteraction", err)
	}
	if err := p.Nudge("missing", runtime.TextContent("x")); !errors.Is(err, runtime.ErrSessionNotFound) {
		t.Fatalf("Nudge on missing session = %v, want ErrSessionNotFound", err)
	}
}

func TestIdleFromProgramStatus(t *testing.T) {
	p, srv := newTestProvider(t)
	b := mustStart(t, p, "a", runtime.Config{})
	// The screen shows a bare shell prompt, which the screen fallback reads as
	// busy (no "❯ " prompt). A program status report decides instead.
	srv.setStatus(b.SessionID, b.BlockID, "working")
	if idle, err := p.SnapshotIdle("a"); err != nil || idle {
		t.Fatalf("SnapshotIdle(working) = %v, %v", idle, err)
	}
	srv.setStatus(b.SessionID, b.BlockID, "idle")
	if idle, err := p.SnapshotIdle("a"); err != nil || !idle {
		t.Fatalf("SnapshotIdle(idle) = %v, %v", idle, err)
	}
	if err := p.WaitForIdle(context.Background(), "a", time.Second); err != nil {
		t.Fatalf("WaitForIdle(idle) = %v", err)
	}
	srv.setStatus(b.SessionID, b.BlockID, "blocked")
	if idle, _ := p.SnapshotIdle("a"); idle {
		t.Fatal("a program blocked on the user must not read as idle")
	}
}

func TestStaleStatusFromAnotherProgramIsIgnored(t *testing.T) {
	p, srv := newTestProvider(t)
	b := mustStart(t, p, "a", runtime.Config{})
	srv.withBlock(b.SessionID, b.BlockID, func(fb *fakeBlock) {
		fb.status = []statusRecord{{State: "idle", UpdatedAt: time.Now().UTC().Format(time.RFC3339Nano), Owner: &statusOwner{PID: 1, Name: "old"}}}
		fb.screen = []string{"working hard (12s · esc to interrupt)"}
	})
	if idle, err := p.SnapshotIdle("a"); err != nil || idle {
		t.Fatalf("SnapshotIdle with a foreign-owner idle record over a busy screen = %v, %v; want false", idle, err)
	}
}

func TestIdleFallsBackToScreen(t *testing.T) {
	p, srv := newTestProvider(t)
	b := mustStart(t, p, "a", runtime.Config{})
	srv.withBlock(b.SessionID, b.BlockID, func(fb *fakeBlock) {
		fb.screen = []string{"╭────╮", "│ ❯ ", "╰────╯", "  ? for shortcuts"}
	})
	if idle, err := p.SnapshotIdle("a"); err != nil || !idle {
		t.Fatalf("SnapshotIdle on a Claude prompt = %v, %v", idle, err)
	}
	srv.withBlock(b.SessionID, b.BlockID, func(fb *fakeBlock) {
		fb.screen = []string{"❯ 1. Yes", "  2. No", "Do you want to proceed?"}
	})
	if idle, _ := p.SnapshotIdle("a"); idle {
		t.Fatal("a permission menu read as idle")
	}
	// Configured prompt prefix.
	if err := p.SetMeta("a", "PC_READY_PROMPT_PREFIX", "$ "); err != nil {
		t.Fatal(err)
	}
	srv.withBlock(b.SessionID, b.BlockID, func(fb *fakeBlock) { fb.screen = []string{"hello", "$"} })
	if idle, _ := p.SnapshotIdle("a"); !idle {
		t.Fatal("configured prompt prefix not honored")
	}
}

func TestWaitForIdleTimesOutAndStopsOnGoneSession(t *testing.T) {
	p, srv := newTestProvider(t)
	b := mustStart(t, p, "a", runtime.Config{})
	srv.setStatus(b.SessionID, b.BlockID, "working")
	start := time.Now()
	err := p.WaitForIdle(context.Background(), "a", 50*time.Millisecond)
	if !errors.Is(err, ErrIdleTimeout) {
		t.Fatalf("WaitForIdle(working) = %v, want ErrIdleTimeout", err)
	}
	if time.Since(start) > 2*time.Second {
		t.Fatal("WaitForIdle overran its bound")
	}
	if err := p.WaitForIdle(context.Background(), "missing", time.Second); !errors.Is(err, runtime.ErrSessionNotFound) {
		t.Fatalf("WaitForIdle(missing) = %v, want ErrSessionNotFound", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := p.WaitForIdle(ctx, "a", time.Second); !errors.Is(err, context.Canceled) {
		t.Fatalf("WaitForIdle(canceled) = %v", err)
	}
}

func TestStartupNudgeWaitsForIdleThenDelivers(t *testing.T) {
	p, srv := newTestProvider(t)
	// The fake's screen shows "$"; tell the provider that is the ready prompt.
	cfg := runtime.Config{WorkDir: t.TempDir(), Nudge: "do the thing", Env: map[string]string{"PC_READY_PROMPT_PREFIX": "$ "}}
	if err := p.Start(context.Background(), "a", cfg); err != nil {
		t.Fatal(err)
	}
	b, _, _ := p.loadBinding("a")
	blk := srv.block(b.SessionID, b.BlockID)
	srv.mu.Lock()
	events := append([]string(nil), blk.events...)
	srv.mu.Unlock()
	if len(events) < 2 || events[0] != "paste:do the thing" || events[1] != "key:enter/" {
		t.Fatalf("startup nudge events = %q", events)
	}
	if v, _ := p.GetMeta("a", metaStartupUnconfirmed); v != "" {
		t.Fatalf("delivery marked unconfirmed: %s", v)
	}
}

func TestRelaunchReusesTheTab(t *testing.T) {
	p, srv := newTestProvider(t)
	old := mustStart(t, p, "a", runtime.Config{})
	if err := p.SetMeta("a", "keep", "me"); err != nil {
		t.Fatal(err)
	}
	if err := p.Relaunch(context.Background(), "a", runtime.Config{WorkDir: t.TempDir()}); err != nil {
		t.Fatal(err)
	}
	nb, ok, _ := p.loadBinding("a")
	if !ok || nb.BlockID == old.BlockID {
		t.Fatal("relaunch did not create a new block")
	}
	if nb.WindowID != old.WindowID || nb.SessionID != old.SessionID {
		t.Fatal("relaunch moved the agent to another tab")
	}
	if srv.block(old.SessionID, old.BlockID) != nil {
		t.Fatal("relaunch left the old block open")
	}
	if nb.WorkDir != old.WorkDir {
		t.Fatalf("relaunch changed the work dir: %q -> %q", old.WorkDir, nb.WorkDir)
	}
	if v, _ := p.GetMeta("a", "keep"); v != "me" {
		t.Fatal("relaunch dropped session metadata")
	}
	if !p.IsRunning("a") {
		t.Fatal("not running after relaunch")
	}
	if err := p.Relaunch(context.Background(), "missing", runtime.Config{}); !errors.Is(err, runtime.ErrSessionNotFound) {
		t.Fatalf("Relaunch(missing) = %v", err)
	}
}

func TestSendKeysTranslatesTmuxNames(t *testing.T) {
	p, srv := newTestProvider(t)
	b := mustStart(t, p, "a", runtime.Config{})
	if err := p.SendKeys("a", "Down", "Enter", "C-c", "y", "Escape", "BTab"); err != nil {
		t.Fatal(err)
	}
	blk := srv.block(b.SessionID, b.BlockID)
	srv.mu.Lock()
	got := strings.Join(blk.events, ",")
	srv.mu.Unlock()
	want := "key:arrow_down/,key:enter/,key:key_c/ctrl,key:key_y/,key:escape/,key:tab/shift"
	if got != want {
		t.Fatalf("SendKeys events = %s\nwant %s", got, want)
	}
}

func TestTranslateKeyTable(t *testing.T) {
	for _, tc := range []struct {
		in, key, mods, text string
	}{
		{"Enter", "enter", "", ""},
		{"C-c", "key_c", "ctrl", ""},
		{"M-x", "key_x", "alt", ""},
		{"Y", "key_y", "shift", "Y"},
		{"5", "digit_5", "", "5"},
		{"Space", "space", "", " "},
		{"PageUp", "page_up", "", ""},
		{"BSpace", "backspace", "", ""},
	} {
		got := translateKey(tc.in)
		if got.payload == nil || got.payload.Key != tc.key || got.payload.Mods != tc.mods || got.payload.Text != tc.text {
			t.Errorf("translateKey(%q) = %+v, want key=%s mods=%s text=%q", tc.in, got.payload, tc.key, tc.mods, tc.text)
		}
	}
	if got := translateKey("hello"); got.payload != nil || got.text != "hello" {
		t.Errorf("translateKey(hello) = %+v, want literal text", got)
	}
}

func TestSecretsNeverReachRexBlockOptions(t *testing.T) {
	p, srv := newTestProvider(t)
	b := mustStart(t, p, "a", runtime.Config{
		Command: "claude --dangerously-skip-permissions",
		Env:     map[string]string{"ANTHROPIC_API_KEY": "sk-secret-value", "PC_AGENT": "mayor"},
	})
	blk := srv.block(b.SessionID, b.BlockID)
	srv.mu.Lock()
	opts := blk.opts
	srv.mu.Unlock()
	if _, ok := opts["env"]; ok {
		t.Fatalf("block options carry env (Rex persists it with the layout): %v", opts)
	}
	for _, v := range []string{"sk-secret-value", "claude"} {
		if strings.Contains(strings.Join(strings.Fields(strings.TrimSpace(toString(opts))), " "), v) {
			t.Fatalf("block options contain %q: %v", v, opts)
		}
	}
	// The secret is not in the meta sidecar either; the identity key is.
	if v, _ := p.GetMeta("a", "ANTHROPIC_API_KEY"); v != "" {
		t.Fatal("API key seeded into the meta sidecar")
	}
	if v, _ := p.GetMeta("a", "PC_AGENT"); v != "mayor" {
		t.Fatalf("PC_AGENT meta = %q", v)
	}
}

func toString(v any) string {
	var b strings.Builder
	var walk func(any)
	walk = func(v any) {
		switch x := v.(type) {
		case map[string]any:
			for k, e := range x {
				b.WriteString(k + " ")
				walk(e)
			}
		case []any:
			for _, e := range x {
				walk(e)
			}
		case string:
			b.WriteString(x + " ")
		}
	}
	walk(v)
	return b.String()
}

func TestLaunchScriptShape(t *testing.T) {
	path := "/tmp/x/pc-rex-launch-1.sh"
	s := launchScript(path, runtime.Config{
		Command:      "claude --model x",
		PromptFlag:   "--prompt",
		PromptSuffix: "'it''s'",
		Env:          map[string]string{"A_KEY": "v'q", "TERM": "dumb", "bad name": "x"},
	}, "city__a")
	for _, want := range []string{
		"rm -f -- '" + path + "'\n",
		"export A_KEY='v'\\''q'\n",
		"export PC_SESSION='city__a'\n",
		"exec /bin/sh -c 'claude --model x --prompt '\\''it'\\'''\\''s'\\'''\n",
	} {
		if !strings.Contains(s, want) {
			t.Errorf("launch script missing %q:\n%s", want, s)
		}
	}
	if strings.Contains(s, "TERM=") || strings.Contains(s, "bad name") {
		t.Errorf("launch script exports TERM or an invalid name:\n%s", s)
	}
	if strings.Index(s, "rm -f") > strings.Index(s, "export") {
		t.Error("launch script must delete itself before anything else")
	}
}

func TestLaunchFilesAreRemovedWhenLaunchFails(t *testing.T) {
	p, srv := newTestProvider(t)
	srv.failMethod["session.new_window"] = errors.New("boom")
	if err := p.Start(context.Background(), "a", runtime.Config{WorkDir: t.TempDir(), Env: map[string]string{"SECRET": "s"}}); err == nil {
		t.Fatal("Start succeeded although the block could not be created")
	}
	entries, _ := os.ReadDir(filepath.Join(p.stateDir, launchDirName))
	if len(entries) != 0 {
		t.Fatalf("launch files left after a failed launch: %d", len(entries))
	}
}

func TestStateIsPrivate(t *testing.T) {
	p, _ := newTestProvider(t)
	mustStart(t, p, "a", runtime.Config{Env: map[string]string{"PC_INSTANCE_TOKEN": "tok"}})
	err := filepath.Walk(p.stateDir, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		perm := info.Mode().Perm()
		if info.IsDir() && perm&0o077 != 0 || !info.IsDir() && perm&0o077 != 0 {
			t.Errorf("%s has mode %o; state must be owner-only", path, perm)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestMissingWorkDirFailsLoudly(t *testing.T) {
	p, srv := newTestProvider(t)
	err := p.Start(context.Background(), "a", runtime.Config{WorkDir: filepath.Join(t.TempDir(), "nope")})
	if err == nil || !strings.Contains(err.Error(), "unavailable") {
		t.Fatalf("Start with a missing workdir = %v", err)
	}
	if srv.sessionCount() != 0 {
		t.Fatal("a Rex session was created for a start that could not proceed")
	}
}

func TestPreStartRunsBeforeLaunchAndFailureAborts(t *testing.T) {
	p, srv := newTestProvider(t)
	wd := filepath.Join(t.TempDir(), "wt")
	if err := p.Start(context.Background(), "a", runtime.Config{
		WorkDir:  wd,
		PreStart: []string{"mkdir -p " + wd},
	}); err != nil {
		t.Fatalf("Start with pre_start creating the workdir: %v", err)
	}
	err := p.Start(context.Background(), "b", runtime.Config{WorkDir: t.TempDir(), PreStart: []string{"exit 9"}})
	if err == nil || !strings.Contains(err.Error(), "pre_start[0]") {
		t.Fatalf("failing pre_start = %v", err)
	}
	if _, ok, _ := p.loadBinding("b"); ok {
		t.Fatal("a block was created although pre_start failed")
	}
	_ = srv
}

func TestAttachFocusesAndIsAttachedReadsOwner(t *testing.T) {
	p, srv := newTestProvider(t)
	b := mustStart(t, p, "a", runtime.Config{})
	if err := p.Attach("a"); err != nil {
		t.Fatal(err)
	}
	if p.IsAttached("a") {
		t.Fatal("IsAttached = true with no owner")
	}
	owner := "client:1"
	srv.withBlock(b.SessionID, b.BlockID, func(fb *fakeBlock) { fb.owner = &owner })
	if !p.IsAttached("a") {
		t.Fatal("IsAttached = false with an owning client")
	}
	if err := p.Attach("missing"); !errors.Is(err, runtime.ErrSessionNotFound) {
		t.Fatalf("Attach(missing) = %v", err)
	}
}

func TestLivenessUsesProgramStatusOwner(t *testing.T) {
	p, srv := newTestProvider(t)
	b := mustStart(t, p, "a", runtime.Config{})
	if got := p.ObserveLiveness("a", []string{"claude"}); !got.Running || got.Alive {
		t.Fatalf("liveness without claude or status = %+v", got)
	}
	srv.setStatus(b.SessionID, b.BlockID, "idle")
	if got := p.ObserveLiveness("a", []string{"claude"}); !got.Alive {
		t.Fatalf("liveness with a live status report = %+v", got)
	}
	if got := p.ObserveLiveness("a", []string{"sh"}); !got.Alive {
		t.Fatalf("liveness by process name = %+v", got)
	}
}

func TestGetLastActivity(t *testing.T) {
	p, srv := newTestProvider(t)
	b := mustStart(t, p, "a", runtime.Config{})
	if ts, err := p.GetLastActivity("a"); err != nil || !ts.IsZero() {
		t.Fatalf("first GetLastActivity = %v, %v; want zero", ts, err)
	}
	srv.withBlock(b.SessionID, b.BlockID, func(fb *fakeBlock) { fb.screen = append(fb.screen, "new output") })
	if ts, _ := p.GetLastActivity("a"); ts.IsZero() {
		t.Fatal("screen change not seen as activity")
	}
	srv.setStatus(b.SessionID, b.BlockID, "working")
	if ts, _ := p.GetLastActivity("a"); time.Since(ts) > time.Second {
		t.Fatalf("working program's activity = %v, want now", ts)
	}
}

func TestClearScrollbackAndCopyTo(t *testing.T) {
	p, srv := newTestProvider(t)
	b := mustStart(t, p, "a", runtime.Config{})
	if err := p.ClearScrollback("a"); err != nil {
		t.Fatal(err)
	}
	if blk := srv.block(b.SessionID, b.BlockID); blk.cleared != 1 {
		t.Fatalf("clear calls = %d", blk.cleared)
	}
	src := filepath.Join(t.TempDir(), "f.txt")
	if err := os.WriteFile(src, []byte("hi"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := p.CopyTo("a", src, "sub/f.txt"); err != nil {
		t.Fatal(err)
	}
	if got, err := os.ReadFile(filepath.Join(b.WorkDir, "sub", "f.txt")); err != nil || string(got) != "hi" {
		t.Fatalf("copied file = %q, %v", got, err)
	}
}

func TestTailLines(t *testing.T) {
	if got := tailLines("a\nb\nc\n\n", 2); got != "b\nc" {
		t.Fatalf("tailLines = %q", got)
	}
	if got := tailLines("a\nb", 0); got != "a\nb" {
		t.Fatalf("tailLines(0) = %q", got)
	}
}

func TestClassifyCLIError(t *testing.T) {
	notFoundErr := classifyCLIError("block.method", errors.New("x"), `Error: ... block not found: block:abc (status=404 code=not_found)`, nil)
	if !errors.Is(notFoundErr, errNotFound) {
		t.Fatalf("not_found classified as %v", notFoundErr)
	}
	if strings.Contains(notFoundErr.Error(), "block:abc") {
		t.Fatal("classified error echoes Rex stderr")
	}
	other := classifyCLIError("session.create", errors.New("x"), "(status=409 code=conflict)", nil)
	if errors.Is(other, errNotFound) || !strings.Contains(other.Error(), "conflict") {
		t.Fatalf("conflict classified as %v", other)
	}
	if err := classifyCLIError("x", errors.New("x"), "", context.DeadlineExceeded); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("timeout classified as %v", err)
	}
}

func TestCLIKillRefusesNonIDTargets(t *testing.T) {
	c := &cliCaller{bin: "/nonexistent"}
	if err := c.killSession(context.Background(), "sparkling-brook"); err == nil || !strings.Contains(err.Error(), "refusing") {
		t.Fatalf("killSession(label) = %v", err)
	}
}

func TestCLIMissingBinaryIsUnavailable(t *testing.T) {
	c := &cliCaller{bin: filepath.Join(t.TempDir(), "rex")}
	if err := c.call(context.Background(), "session.list", nil, nil); !errors.Is(err, ErrServerUnavailable) {
		t.Fatalf("call with missing CLI = %v", err)
	}
}

func TestCLIEnvNeverAutostarts(t *testing.T) {
	env := (&cliCaller{server: "unix:///tmp/x.sock"}).cliEnv()
	joined := strings.Join(env, "\n")
	if !strings.Contains(joined, "REX_AUTOSTART=0") || !strings.Contains(joined, "REX_SERVER=unix:///tmp/x.sock") {
		t.Fatalf("cli env = %v", env)
	}
}

func TestCapabilities(t *testing.T) {
	p, _ := newTestProvider(t)
	c := p.Capabilities()
	if !c.CanReportActivity || c.CanReportAttachment || !c.NeedsClaimBackstop {
		t.Fatalf("capabilities = %+v", c)
	}
}

func TestDismissKnownDialogsOnPlainPromptReturns(t *testing.T) {
	p, _ := newTestProvider(t)
	mustStart(t, p, "a", runtime.Config{})
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := p.DismissKnownDialogs(ctx, "a", 2*time.Second); err != nil {
		t.Fatalf("DismissKnownDialogs = %v", err)
	}
	if err := p.DismissKnownDialogs(ctx, "missing", time.Second); !errors.Is(err, runtime.ErrSessionNotFound) {
		t.Fatalf("DismissKnownDialogs(missing) = %v", err)
	}
}

func TestDismissKnownDialogsAcceptsWorkspaceTrust(t *testing.T) {
	p, srv := newTestProvider(t)
	b := mustStart(t, p, "a", runtime.Config{})
	srv.withBlock(b.SessionID, b.BlockID, func(fb *fakeBlock) {
		// Claude Code's workspace-trust dialog (same fixture text as the
		// shared dialog tests).
		fb.screen = []string{
			"Quick safety check: Is this a project you created or one you trust?",
			"",
			"❯ Yes, I trust this folder",
			"  No, exit",
			"",
			"Enter to confirm · Esc to cancel",
		}
	})
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	done := make(chan error, 1)
	go func() { done <- p.DismissKnownDialogs(ctx, "a", 3*time.Second) }()
	// Once Enter lands, the dialog is replaced by the agent prompt.
	deadline := time.After(8 * time.Second)
	tick := time.NewTicker(10 * time.Millisecond)
	defer tick.Stop()
	for {
		select {
		case err := <-done:
			if err != nil {
				t.Fatalf("DismissKnownDialogs = %v", err)
			}
			blk := srv.block(b.SessionID, b.BlockID)
			srv.mu.Lock()
			events := strings.Join(blk.events, ",")
			srv.mu.Unlock()
			if !strings.Contains(events, "key:enter/") {
				t.Fatalf("trust dialog not confirmed; events=%s", events)
			}
			return
		case <-tick.C:
			srv.withBlock(b.SessionID, b.BlockID, func(fb *fakeBlock) {
				for _, e := range fb.events {
					if e == "key:enter/" {
						fb.screen = []string{"╭───╮", "│ ❯ ", "╰───╯"}
					}
				}
			})
		case <-deadline:
			t.Fatal("DismissKnownDialogs did not finish")
		}
	}
}

func TestCleanupLiveProcessReads(t *testing.T) {
	p, srv := newTestProvider(t)
	mustStart(t, p, "a", runtime.Config{})
	mustStart(t, p, "b", runtime.Config{})
	before := len(srv.callLog())
	names, sweep, err := p.ListRunningForDeadCheck()
	if err != nil || len(names) != 2 {
		t.Fatalf("list: %v %v", names, err)
	}
	for _, name := range names {
		if dead, err := sweep.IsDeadRuntimeSession(name); err != nil || dead {
			t.Fatalf("dead %s: %t %v", name, dead, err)
		}
	}
	calls := strings.Join(srv.callLog()[before:], " ")
	if got := strings.Count(calls, "/process"); got != 2 {
		t.Fatalf("process reads=%d want 2: %s", got, calls)
	}
}

func TestCleanupChecksAreOneShotAndFailClosed(t *testing.T) {
	p, srv := newTestProvider(t)
	b := mustStart(t, p, "a", runtime.Config{})
	list := func() runtime.DeadRuntimeSessionChecker {
		t.Helper()
		names, check, err := p.ListRunningForDeadCheck()
		if err != nil || len(names) != 1 {
			t.Fatalf("list=%v err=%v", names, err)
		}
		return check
	}
	check := list()
	if dead, err := check.IsDeadRuntimeSession("a"); dead || err != nil {
		t.Fatalf("live: %v %v", dead, err)
	}
	srv.setDown(true)
	if dead, err := check.IsDeadRuntimeSession("a"); dead || err == nil {
		t.Fatalf("second check: %v %v", dead, err)
	}
	if _, _, err := p.ListRunningForDeadCheck(); !errors.Is(err, runtime.ErrRuntimeUnavailable) {
		t.Fatalf("new sweep: %v", err)
	}
	srv.setDown(false)
	check = list()
	b.ChildPID++
	if err := p.saveBinding(b); err != nil {
		t.Fatal(err)
	}
	if dead, err := check.IsDeadRuntimeSession("a"); !dead || err != nil {
		t.Fatalf("new binding: %v %v", dead, err)
	}
}

func TestCleanupCheckInvalidatedOnInputAndRestart(t *testing.T) {
	p, srv := newTestProvider(t)
	b := mustStart(t, p, "a", runtime.Config{})
	_, check, err := p.ListRunningForDeadCheck()
	if err != nil {
		t.Fatal(err)
	}
	srv.setStatus(b.SessionID, b.BlockID, "blocked")
	if err := p.Nudge("a", runtime.TextContent("hello")); !errors.Is(err, runtime.ErrPendingInteraction) {
		t.Fatalf("permission: %v", err)
	}
	srv.setStatus(b.SessionID, b.BlockID, "idle")
	if err := p.Nudge("a", runtime.TextContent("exit 3")); err != nil {
		t.Fatal(err)
	}
	if dead, err := check.IsDeadRuntimeSession("a"); !dead || err != nil {
		t.Fatalf("after input: %v %v", dead, err)
	}
	mustStart(t, p, "a", runtime.Config{})
	_, check, err = p.ListRunningForDeadCheck()
	if err != nil {
		t.Fatal(err)
	}
	if err := p.Stop("a"); err != nil {
		t.Fatal(err)
	}
	mustStart(t, p, "a", runtime.Config{})
	srv.setDown(true)
	if dead, err := check.IsDeadRuntimeSession("a"); dead || err == nil {
		t.Fatalf("restart: %v %v", dead, err)
	}
}
