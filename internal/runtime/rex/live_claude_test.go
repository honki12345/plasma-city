package rex

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/honki12345/plasma-city/internal/runtime"
)

// LiveClaudeEnvVar opts into the live Claude journey: a real Claude Code CLI
// started in a Rex tab by this provider. It costs one short model request, so
// it is off by default and separate from PC_REX_LIVE_TESTS.
const LiveClaudeEnvVar = "PC_LIVE_CLAUDE"

// liveClaudeModelEnvVar picks the model for the journey (default haiku).
const liveClaudeModelEnvVar = "PC_LIVE_CLAUDE_MODEL"

// testLabelPrefix marks every Rex session a test creates, so a human looking
// at the Rex app can tell test sessions from real cities.
const testLabelPrefix = "PC test"

func liveClaudeSkipReason(short bool, optIn string, rexErr, claudeErr error) string {
	if short {
		return "skipping live Claude journey in -short mode"
	}
	if strings.TrimSpace(optIn) != "1" {
		return "skipping live Claude journey; set " + LiveClaudeEnvVar + "=1 to run it against the local Rex server and the claude CLI"
	}
	if rexErr != nil {
		return "skipping live Claude journey: Rex not available on this machine: " + rexErr.Error()
	}
	if claudeErr != nil {
		return "skipping live Claude journey: claude CLI not found: " + claudeErr.Error()
	}
	return ""
}

func TestLiveClaudeSkipReason(t *testing.T) {
	if liveClaudeSkipReason(false, "1", nil, nil) != "" {
		t.Fatal("opted-in live Claude journey should run")
	}
	for _, r := range []string{
		liveClaudeSkipReason(true, "1", nil, nil),
		liveClaudeSkipReason(false, "", nil, nil),
		liveClaudeSkipReason(false, "1", os.ErrNotExist, nil),
		liveClaudeSkipReason(false, "1", nil, os.ErrNotExist),
	} {
		if r == "" {
			t.Fatal("live Claude journey must skip without opt-in, in -short, without Rex, or without claude")
		}
	}
	if !strings.Contains(liveClaudeSkipReason(false, "1", os.ErrNotExist, nil), "Rex not available") {
		t.Fatal("a machine without Rex must say so")
	}
}

func TestSessionLabelPrefix(t *testing.T) {
	p := New(Config{CityName: "c", StateDir: t.TempDir(), caller: newFakeRex()})
	if got := p.SessionLabel(); got != "PC c" {
		t.Fatalf("default label = %q", got)
	}
	p = New(Config{CityName: "c", StateDir: t.TempDir(), caller: newFakeRex(), LabelPrefix: testLabelPrefix})
	if got := p.SessionLabel(); got != "PC test c" {
		t.Fatalf("test label = %q", got)
	}
	t.Setenv(LabelPrefixEnvVar, "PC test")
	p = New(Config{CityName: "c", StateDir: t.TempDir(), caller: newFakeRex()})
	if got := p.SessionLabel(); got != "PC test c" {
		t.Fatalf("env label = %q", got)
	}
}

func TestCloseOwnedSessionClosesOnlyItsOwnSession(t *testing.T) {
	p, srv := newTestProvider(t)
	foreign := srv.addForeignSession("sparkling-brook")
	mustStart(t, p, "a", runtime.Config{})
	mustStart(t, p, "b", runtime.Config{})
	id, ok, err := p.OwnedSessionID()
	if err != nil || !ok || id == "" {
		t.Fatalf("OwnedSessionID = %q, %v, %v", id, ok, err)
	}
	closed, err := p.CloseOwnedSession(context.Background())
	if err != nil || !closed {
		t.Fatalf("CloseOwnedSession = %v, %v", closed, err)
	}
	srv.mu.Lock()
	_, stillOpen := srv.sessions[id]
	_, foreignOpen := srv.sessions[foreign]
	srv.mu.Unlock()
	if stillOpen {
		t.Fatal("owned session still open")
	}
	if !foreignOpen {
		t.Fatal("foreign session was closed")
	}
	if _, ok, _ := p.OwnedSessionID(); ok {
		t.Fatal("session record kept after close")
	}
	if names, _ := p.ListRunning(""); len(names) != 0 {
		t.Fatalf("bindings survived: %v", names)
	}
	if closed, err := p.CloseOwnedSession(context.Background()); err != nil || closed {
		t.Fatalf("second CloseOwnedSession = %v, %v", closed, err)
	}
	labels, err := p.SessionLabels(context.Background(), "PC ")
	if err != nil || len(labels) != 0 {
		t.Fatalf("SessionLabels = %v, %v", labels, err)
	}
}

// stageLiveClaudeConfig builds a throwaway Claude config dir: onboarding
// done (so no login/onboarding flow) but the work dir NOT trusted, so Claude
// opens on its workspace-trust dialog and, with
// --dangerously-skip-permissions, its bypass-permissions warning — the
// startup dialogs Plasma City must clear by itself. Only the "env" block of
// the host's Claude settings (the endpoint/credential the host CLI already
// uses) is carried over; hooks, plugins and history are not.
func stageLiveClaudeConfig(t *testing.T) string {
	t.Helper()
	dir := filepath.Join(t.TempDir(), "claude-config")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	settings := map[string]any{}
	if home, err := os.UserHomeDir(); err == nil {
		if data, err := os.ReadFile(filepath.Join(home, ".claude", "settings.json")); err == nil {
			var host map[string]any
			if json.Unmarshal(data, &host) == nil {
				if env, ok := host["env"].(map[string]any); ok && len(env) > 0 {
					settings["env"] = env
				}
			}
		}
	}
	writeJSONFile(t, filepath.Join(dir, "settings.json"), settings)
	state := map[string]any{"hasCompletedOnboarding": true, "theme": "dark"}
	writeJSONFile(t, filepath.Join(dir, ".claude.json"), state)
	return dir
}

func writeJSONFile(t *testing.T, path string, v any) {
	t.Helper()
	data, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatal(err)
	}
}

// dialogMarkers are the startup dialogs this journey expects Claude to open
// on and Plasma City to clear.
var dialogMarkers = map[string][]string{
	"workspace_trust":    {"Quick safety check", "trust this folder"},
	"bypass_permissions": {"Bypass Permissions mode"},
}

func screenDialogs(screen string) []string {
	var seen []string
	for kind, needles := range dialogMarkers {
		for _, n := range needles {
			if strings.Contains(screen, n) {
				seen = append(seen, kind)
				break
			}
		}
	}
	return seen
}

// TestLiveClaudeStartupDialogsAndReply starts the real Claude Code CLI in a
// Rex tab through the provider (no human at the keyboard), checks that the
// provider clears the startup dialogs on its own and the agent reaches its
// input prompt, then sends one short request and reads the answer off the
// screen. The test owns one Rex session ("PC test claude-live-…") and closes
// it on the way out, pass or fail.
func TestLiveClaudeStartupDialogsAndReply(t *testing.T) {
	bin := strings.TrimSpace(os.Getenv(BinEnvVar))
	if bin == "" {
		bin = DefaultBin
	}
	_, rexErr := os.Stat(bin)
	claudePath, claudeErr := exec.LookPath("claude")
	if reason := liveClaudeSkipReason(testing.Short(), os.Getenv(LiveClaudeEnvVar), rexErr, claudeErr); reason != "" {
		t.Skip(reason)
	}

	city := fmt.Sprintf("claude-live-%d", time.Now().UnixNano())
	p := New(Config{CityName: city, StateDir: t.TempDir(), CityRoot: t.TempDir(), Bin: bin, LabelPrefix: testLabelPrefix})
	if err := p.ConfigureServer(); err != nil {
		t.Fatalf("opted into the live Claude journey but the Rex server is not reachable (plasma city never starts it): %v", err)
	}
	label := p.SessionLabel()
	const name = "claude_live"
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		if err := p.Stop(name); err != nil {
			t.Errorf("cleanup Stop: %v", err)
		}
		if _, err := p.CloseOwnedSession(ctx); err != nil {
			t.Errorf("cleanup close session: %v", err)
		}
		left, err := p.SessionLabels(ctx, label)
		if err != nil {
			t.Errorf("cleanup list: %v", err)
		} else if len(left) != 0 {
			t.Errorf("test Rex session %q still open after cleanup: %v", label, left)
		} else {
			t.Logf("cleanup: Rex session %q closed; no session with that label remains", label)
		}
	})

	model := strings.TrimSpace(os.Getenv(liveClaudeModelEnvVar))
	if model == "" {
		model = "haiku"
	}
	// The work dir lives outside any git repository, so the trust dialog is
	// about this folder alone (a temp dir under a repo would offer to trust
	// the whole repository).
	work, err := os.MkdirTemp("/tmp", "pc-test-claude-live-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(work) })
	cfg := runtime.Config{
		WorkDir:                work,
		Command:                fmt.Sprintf("%q --dangerously-skip-permissions --model %s", claudePath, model),
		ProcessNames:           []string{"node", "claude"},
		EmitsPermissionWarning: true,
		ReadyPromptPrefix:      defaultReadyPrompt,
		Env: map[string]string{
			"CLAUDE_CONFIG_DIR":                        stageLiveClaudeConfig(t),
			"CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
			"DISABLE_AUTOUPDATER":                      "1",
			"PC_READY_PROMPT_PREFIX":                   defaultReadyPrompt,
		},
	}

	// Watch the screen while Start runs so the journey proves a dialog was
	// actually shown and then cleared, not merely that none appeared.
	var (
		mu         sync.Mutex
		dialogSeen = map[string]string{}
	)
	watchCtx, stopWatch := context.WithCancel(context.Background())
	watchDone := make(chan struct{})
	go func() {
		defer close(watchDone)
		for watchCtx.Err() == nil {
			if screen, err := p.Peek(name, 60); err == nil {
				for _, kind := range screenDialogs(screen) {
					mu.Lock()
					if _, ok := dialogSeen[kind]; !ok {
						dialogSeen[kind] = screen
					}
					mu.Unlock()
				}
			}
			select {
			case <-watchCtx.Done():
			case <-time.After(150 * time.Millisecond):
			}
		}
	}()

	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	defer cancel()
	startErr := p.Start(ctx, name, cfg)
	stopWatch()
	<-watchDone
	if startErr != nil {
		screen, _ := p.Peek(name, 40)
		t.Fatalf("Start: %v\nscreen:\n%s", startErr, screen)
	}
	if id, ok, _ := p.OwnedSessionID(); ok {
		t.Logf("live Rex session %s (%q)", id, label)
	}

	if err := p.WaitForIdle(ctx, name, 90*time.Second); err != nil {
		screen, _ := p.Peek(name, 40)
		t.Fatalf("Claude did not reach its input prompt after the startup dialogs: %v\nscreen:\n%s", err, screen)
	}
	ready, err := p.Peek(name, 40)
	if err != nil {
		t.Fatalf("Peek: %v", err)
	}
	if left := screenDialogs(ready); len(left) != 0 {
		t.Fatalf("startup dialog still on screen at the ready prompt: %v\n%s", left, ready)
	}
	mu.Lock()
	for kind, screen := range dialogSeen {
		t.Logf("startup dialog shown and cleared by plasma city: %s; screen excerpt:\n%s", kind, excerptAround(screen, dialogMarkers[kind]))
	}
	_, trustSeen := dialogSeen["workspace_trust"]
	mu.Unlock()
	if !trustSeen {
		t.Errorf("Claude never showed the workspace-trust dialog for an untrusted work dir; the journey did not exercise dialog handling\nready screen:\n%s", ready)
	}
	t.Logf("ready screen:\n%s", ready)

	// One short request. The answer does not occur in the prompt, and it
	// must show up on one of Claude's reply lines ("⏺ …"), so finding it means
	// the model replied.
	const want = "42"
	prompt := "What is 17 plus 25? Reply with only the number."
	if err := p.Nudge(name, runtime.TextContent(prompt)); err != nil {
		t.Fatalf("Nudge: %v", err)
	}
	var answer string
	livePoll(t, "Claude's reply on screen", 3*time.Minute, func() (bool, string) {
		screen, err := p.Peek(name, 60)
		answer = screen
		return err == nil && replyLineContains(screen, want), screen
	})
	if err := p.WaitForIdle(ctx, name, 60*time.Second); err != nil {
		t.Logf("WaitForIdle after the reply: %v", err)
	}
	if final, err := p.Peek(name, 30); err == nil {
		answer = final
	}
	t.Logf("reply screen:\n%s", answer)
}

func excerptAround(screen string, needles []string) string {
	lines := strings.Split(screen, "\n")
	for i, l := range lines {
		for _, n := range needles {
			if strings.Contains(l, n) {
				lo, hi := i-2, i+8
				if lo < 0 {
					lo = 0
				}
				if hi > len(lines) {
					hi = len(lines)
				}
				return strings.Join(lines[lo:hi], "\n")
			}
		}
	}
	return tailLines(screen, 10)
}

// replyLineContains reports whether one of Claude's reply lines ("⏺ …")
// contains want as a whole word.
func replyLineContains(screen, want string) bool {
	for _, l := range strings.Split(screen, "\n") {
		rest, ok := strings.CutPrefix(strings.TrimSpace(l), "\u23fa")
		if !ok {
			continue
		}
		for _, f := range strings.FieldsFunc(rest, func(r rune) bool {
			return !(r >= '0' && r <= '9' || r >= 'A' && r <= 'Z' || r >= 'a' && r <= 'z')
		}) {
			if f == want {
				return true
			}
		}
	}
	return false
}

func TestReplyLineContains(t *testing.T) {
	screen := "\u276f What is 17 plus 25? Reply with only the number.\n\n\u23fa 42\n"
	if !replyLineContains(screen, "42") {
		t.Fatal("reply line not found")
	}
	if replyLineContains("\u276f say 42\n", "42") {
		t.Fatal("the prompt line is not a reply")
	}
	if replyLineContains("\u23fa 420\n", "42") {
		t.Fatal("must match a whole word")
	}
}

// A dialog an agent draws after its input prompt (Codex: update notice, then
// hook review) is noticed in the settle window and answered.
func TestDismissKnownDialogsAnswersLateDialogs(t *testing.T) {
	p, srv := newTestProvider(t)
	b := mustStart(t, p, "late", runtime.Config{})
	screens := []string{
		"› Ask Codex to do anything",
		"  Hooks need review\n› 1. Review hooks\n  2. Trust all and continue\n  3. Continue without trusting (hooks won't run)\n  enter confirm · esc skip",
	}
	setScreen := func(text string) {
		srv.withBlock(b.SessionID, b.BlockID, func(fb *fakeBlock) {
			fb.screen = strings.Split(text, "\n")
			fb.input = ""
		})
	}
	setScreen(screens[0])
	// The hook review shows up only after the dialog sequence has seen the
	// prompt once: swap the screen on the first key-less poll of the settle
	// window, as Codex does when it draws "›" first.
	srv.mu.Lock()
	srv.onFormat = func(fb *fakeBlock, n int) {
		if n == 3 {
			fb.screen = strings.Split(screens[1], "\n")
		}
	}
	srv.mu.Unlock()
	prev := lateDialogSettle
	lateDialogSettle = 300 * time.Millisecond
	t.Cleanup(func() { lateDialogSettle = prev })
	if err := p.DismissKnownDialogs(context.Background(), "late", 200*time.Millisecond); err != nil {
		t.Fatal(err)
	}
	var events []string
	srv.withBlock(b.SessionID, b.BlockID, func(fb *fakeBlock) { events = append(events, fb.events...) })
	if !strings.Contains(strings.Join(events, ","), "key:arrow_down") {
		t.Fatalf("late hook review not answered; events: %v", events)
	}
}
