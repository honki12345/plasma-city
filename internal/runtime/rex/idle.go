package rex

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/honki12345/plasma-city/internal/runtime"
)

// Idle detection has two sources, in order:
//
//  1. OSC 7501 program status. Claude Code (and other programs) report
//     idle/working/blocked/done/error to the terminal themselves, and Rex
//     serves the newest report per block. A report is trusted only when it was
//     made by the block's current foreground program (Rex records the
//     reporter's pid and name), so a stale record left by an earlier program
//     cannot make a busy block look idle.
//  2. The screen. When there is no trustworthy report, the block's screen is
//     read and judged the way the tmux provider does: a ready prompt with no
//     busy indicator and no permission prompt.

// idleVerdict is one observation's answer.
type idleVerdict int

const (
	verdictUnknown idleVerdict = iota // no decision from this source
	verdictIdle
	verdictBusy
)

// ErrIdleTimeout reports that WaitForIdle's bound elapsed before the session
// was seen idle.
var ErrIdleTimeout = errors.New("rex: agent not idle before timeout")

// rootRecord returns the root (id-less) OSC 7501 record, if any.
func rootRecord(ps programStatusReply) (statusRecord, bool) {
	for _, r := range ps.Records {
		if r.ID == "" {
			return r, true
		}
	}
	return statusRecord{}, false
}

// ownerIsForeground reports whether the record was made by the block's current
// foreground program. Rex compares by pid and name because pids are reused.
func ownerIsForeground(r statusRecord, proc processReply) bool {
	if r.Owner == nil || r.Owner.PID <= 0 {
		return false
	}
	for _, cand := range []*procInfo{proc.Foreground, proc.Child} {
		if cand != nil && cand.PID == r.Owner.PID && (r.Owner.Name == "" || cand.Name == r.Owner.Name) {
			return true
		}
	}
	return false
}

// statusVerdict maps a program status reading to an idle verdict.
func statusVerdict(ps programStatusReply, proc processReply) idleVerdict {
	root, ok := rootRecord(ps)
	if !ok || !ownerIsForeground(root, proc) {
		return verdictUnknown
	}
	switch root.State {
	case "idle", "done":
		return verdictIdle
	case "working", "blocked":
		// blocked: waiting for the user — text typed now would answer a
		// prompt, so it is not an idle boundary.
		return verdictBusy
	case "error":
		return verdictUnknown // failed and stopped; let the screen decide
	default:
		return verdictUnknown
	}
}

// ── screen fallback ──────────────────────────────────────────────────────────

const defaultReadyPrompt = "❯ "

var busySpinnerRe = regexp.MustCompile(`\([0-9]+[ms][^)]*[·•]`)

// screenBusy reports agent busy markers (Claude/Codex "esc to interrupt", the
// Claude elapsed-time spinner, Gemini's cancel hint).
func screenBusy(lines []string) bool {
	for _, l := range lines {
		if strings.Contains(l, "esc to interrupt") ||
			strings.Contains(l, "Press Esc or Ctrl+C to cancel") ||
			busySpinnerRe.MatchString(l) {
			return true
		}
	}
	return false
}

var numberedOptionRe = regexp.MustCompile(`^[0-9]+\.\s`)

// screenShowsApproval reports a permission/approval menu ("❯ 1. Yes"), which
// matches the prompt glyph but is not an input box.
func screenShowsApproval(lines []string) bool {
	for _, l := range lines {
		t := strings.TrimSpace(strings.ReplaceAll(l, "\u00a0", " "))
		if rest, ok := strings.CutPrefix(t, "❯"); ok && numberedOptionRe.MatchString(strings.TrimSpace(rest)) {
			return true
		}
		if strings.Contains(t, "Do you want to proceed?") || strings.Contains(t, "Do you want to make this edit") {
			return true
		}
	}
	return false
}

func stripBoxBorder(s string) string {
	s = strings.TrimLeft(s, " \t")
	r := []rune(s)
	if len(r) > 0 && (r[0] == '│' || r[0] == '┃') {
		return strings.TrimLeft(string(r[1:]), " \t")
	}
	return s
}

// screenVerdict judges the tail of a screen capture. prefix is the configured
// ready prompt ("" uses Claude's "❯ ").
func screenVerdict(text, prefix string) idleVerdict {
	lines := strings.Split(text, "\n")
	if len(lines) > 120 {
		lines = lines[len(lines)-120:]
	}
	if screenBusy(lines) || screenShowsApproval(lines) {
		return verdictBusy
	}
	if strings.TrimSpace(prefix) == "" {
		prefix = defaultReadyPrompt
	}
	want := strings.TrimSpace(strings.ReplaceAll(prefix, "\u00a0", " "))
	for _, l := range lines {
		t := stripBoxBorder(strings.ReplaceAll(l, "\u00a0", " "))
		t = strings.TrimRight(t, " \t")
		if t == "" {
			continue
		}
		if t == want || strings.HasPrefix(t, want+" ") {
			return verdictIdle
		}
	}
	return verdictBusy
}

// ── observation ──────────────────────────────────────────────────────────────

// idleObservation takes one look at a session: program status first, the
// screen when the status cannot decide. It returns runtime.ErrSessionNotFound
// for a session that is gone or no longer running.
func (p *Provider) idleObservation(ctx context.Context, name, prefix string) (idleVerdict, string, error) {
	st, err := p.observe(ctx, name)
	if err != nil {
		return verdictUnknown, "", err
	}
	if !st.exists || !st.running {
		return verdictUnknown, "", runtime.ErrSessionNotFound
	}
	if ps, err := p.api.programStatus(ctx, st.b.SessionID, st.b.BlockID); err == nil {
		if v := statusVerdict(ps, st.proc); v != verdictUnknown {
			return v, "program_status", nil
		}
	}
	text, err := p.api.screenText(ctx, st.b.SessionID, st.b.BlockID)
	if err != nil {
		return verdictUnknown, "", mapGone(err)
	}
	return screenVerdict(text, prefix), "screen", nil
}

func (p *Provider) readyPrefix(name string) string {
	v, _ := p.GetMeta(name, "PC_READY_PROMPT_PREFIX")
	return v
}

// SnapshotIdle reports, in one observation, whether the session is at an idle
// input boundary.
func (p *Provider) SnapshotIdle(name string) (bool, error) {
	v, _, err := p.idleObservation(context.Background(), name, p.readyPrefix(name))
	if err != nil {
		return false, err
	}
	return v == verdictIdle, nil
}

// idlePollInterval is the pause between idle observations.
var idlePollInterval = 200 * time.Millisecond

// WaitForIdle polls until the session is idle (two consecutive idle readings
// from the screen, or one from a program-status report, which is the program's
// own word) or timeout elapses. A gone session ends the wait at once.
func (p *Provider) WaitForIdle(ctx context.Context, name string, timeout time.Duration) error {
	prefix := p.readyPrefix(name)
	deadline := time.Now().Add(timeout)
	consecutive := 0
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		v, source, err := p.idleObservation(ctx, name, prefix)
		switch {
		case errors.Is(err, runtime.ErrSessionNotFound), isUnavailable(err):
			return err
		case err != nil:
			consecutive = 0
		case v == verdictIdle && source == "program_status":
			return nil
		case v == verdictIdle:
			consecutive++
			if consecutive >= 2 {
				return nil
			}
		default:
			consecutive = 0
		}
		if !time.Now().Before(deadline) {
			return fmt.Errorf("%w (%v)", ErrIdleTimeout, timeout)
		}
		wait := idlePollInterval
		if rem := time.Until(deadline); rem < wait {
			wait = rem
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(wait):
		}
	}
}

// DismissKnownDialogs dismisses the startup dialogs the shared runtime helper
// knows (workspace trust, bypass-permissions warning, theme picker, …) by
// reading the block's screen and sending keys, exactly as tmux does.
func (p *Provider) DismissKnownDialogs(ctx context.Context, name string, timeout time.Duration) error {
	b, ok, err := p.loadBinding(name)
	if err != nil {
		return err
	}
	if !ok {
		return runtime.ErrSessionNotFound
	}
	trustRoot := runtime.WorkspaceImportTrustRoot(ctx, b.WorkDir)
	peek := func(lines int) (string, error) { return p.Peek(name, lines) }
	accept := func() error {
		return runtime.AcceptStartupDialogsWithTimeout(ctx, timeout, peek,
			func(keys ...string) error { return p.SendKeys(name, keys...) },
			runtime.WithTrustedImportRoot(trustRoot),
		)
	}
	if err := accept(); err != nil {
		return err
	}
	// Some agents draw their input prompt before a dialog: Codex shows "›"
	// and only then its update notice or hook review. Watch the screen for a
	// short settle window; a dialog that turns up re-runs the sequence (each
	// pass answers at least one dialog, so the rounds are bounded).
	for round := 0; round < lateDialogRounds; round++ {
		if !waitForLateDialog(ctx, peek, lateDialogSettle) {
			return nil
		}
		if err := accept(); err != nil {
			return err
		}
	}
	return nil
}

// lateDialogSettle is how long the agent's input prompt must stay on screen
// with no known startup dialog before the agent counts as started;
// lateDialogWait caps the whole wait (an agent that never draws a prompt
// is left to the readiness checks); lateDialogRounds bounds the re-runs.
var (
	lateDialogSettle = 6 * time.Second
	lateDialogWait   = 30 * time.Second
	lateDialogRounds = 4
)

// waitForLateDialog watches the screen until the input prompt has been
// showing for settle with no known startup dialog (false), a known dialog
// appears (true), or lateDialogWait runs out (false).
func waitForLateDialog(ctx context.Context, peek func(int) (string, error), settle time.Duration) bool {
	deadline := time.Now().Add(lateDialogWait)
	var promptSince time.Time
	for time.Now().Before(deadline) {
		if content, err := peek(120); err == nil {
			if runtime.ContainsKnownStartupDialog(content) {
				return true
			}
			if screenShowsPrompt(content) {
				if promptSince.IsZero() {
					promptSince = time.Now()
				}
				if time.Since(promptSince) >= settle {
					return false
				}
			} else {
				promptSince = time.Time{}
			}
		}
		select {
		case <-ctx.Done():
			return false
		case <-time.After(250 * time.Millisecond):
		}
	}
	return false
}

// screenShowsPrompt reports an agent input line: Claude's "❯", Codex's "›",
// or a plain ">" at the start of a line.
func screenShowsPrompt(content string) bool {
	for _, l := range strings.Split(content, "\n") {
		t := stripBoxBorder(strings.ReplaceAll(l, "\u00a0", " "))
		for _, g := range []string{"\u276f", "\u203a", ">"} {
			if rest, ok := strings.CutPrefix(t, g); ok && (rest == "" || strings.HasPrefix(rest, " ") && !numberedOptionRe.MatchString(strings.TrimSpace(rest))) {
				return true
			}
		}
	}
	return false
}

// ── activity sampling ────────────────────────────────────────────────────────

// activitySampler remembers a digest of each session's screen and when it last
// changed. Rex reports no last-output time, so GetLastActivity derives one.
type activitySampler struct {
	mu   sync.Mutex
	seen map[string]activitySample
}

type activitySample struct {
	digest  [32]byte
	changed time.Time
}

// observe records text as the session's current screen and returns when the
// screen last changed. The first observation returns zero (unknown).
func (a *activitySampler) observe(name, text string, now time.Time) time.Time {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.seen == nil {
		a.seen = make(map[string]activitySample)
	}
	d := sha256.Sum256([]byte(text))
	prev, ok := a.seen[name]
	switch {
	case !ok:
		a.seen[name] = activitySample{digest: d}
		return time.Time{}
	case prev.digest != d:
		a.seen[name] = activitySample{digest: d, changed: now}
		return now
	default:
		return prev.changed
	}
}

func (a *activitySampler) forget(name string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	delete(a.seen, name)
}
