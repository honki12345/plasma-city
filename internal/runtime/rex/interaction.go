package rex

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/honki12345/plasma-city/internal/runtime"
)

// Pending interactions (runtime.InteractionProvider).
//
// A program that follows the Program Status Protocol (OSC 7501) says when it
// waits on the user: state=blocked with kind=permission (approve something),
// kind=question (pick or type an answer) or kind=auth (a login), and msg says
// what. Rex keeps the newest report per tab; it is trusted only when the tab's
// current foreground program made it (ownerIsForeground).
//
// Pi (pi-coding-agent 1.10) reports every dialog it opens this way, with the
// first line of the dialog's title as msg. It has no per-tool permission
// prompt; the dialogs it can open are
//
//   - "Trust project folder?" (kind=permission) at startup, unless pi runs
//     with --approve, as Plasma City's Pi agents do;
//   - "Session cwd does not exist: …" (kind=question) when a resumed session's
//     folder is gone;
//   - a login (kind=auth);
//   - selectors, confirmations (Yes/No, kind=permission) and text inputs that
//     extensions open (kind=question).
//
// Its selectors list one option per row under the title, the chosen one
// marked "→ ", above a "↑↓ navigate" key hint. Respond picks an option by its
// label: it moves the cursor with Up/Down, checks the cursor is on that
// option, then presses Enter. A text input takes the text and Enter. A login
// is never answered remotely.
//
// When the program reports nothing, the screen alone is used: a Pi selector at
// the bottom of the tab counts as a pending question.

var _ runtime.InteractionProvider = (*Provider)(nil)

// Pending kinds this provider reports. A permission is reported as
// "approval", the kind the dashboard's Approve/Deny buttons answer.
const (
	pendingKindApproval = "approval"
	pendingKindQuestion = "question"
	pendingKindAuth     = "auth"
)

// Pending sources, reported in Metadata["source"].
const (
	pendingSourceStatus = "program_status"
	pendingSourceScreen = "screen"
)

// Response actions besides a free-text answer.
const (
	respondApprove = "approve"
	respondDeny    = "deny"
	respondSelect  = "select" // Text is the exact option label
	respondText    = "text"   // Text is typed into an input
)

// blockedReport is the program's own OSC 7501 report that it is waiting on
// the user.
type blockedReport struct {
	Kind      string // permission, question, auth, or "" when it did not say
	Msg       string
	App       string
	UpdatedAt string
}

// blockedFromStatus returns the root record's blocked report when the tab's
// foreground program made it.
func blockedFromStatus(ps programStatusReply, proc processReply) (blockedReport, bool) {
	root, ok := rootRecord(ps)
	if !ok || root.State != "blocked" || !ownerIsForeground(root, proc) {
		return blockedReport{}, false
	}
	app := root.EffectiveApp
	if app == "" {
		app = root.App
	}
	return blockedReport{Kind: root.Kind, Msg: strings.TrimSpace(root.Msg), App: app, UpdatedAt: root.UpdatedAt}, true
}

// ── Pi selector on screen ────────────────────────────────────────────────────

// selectorMenu is a selector read off the screen.
type selectorMenu struct {
	Options []string
	Cursor  int // index of the option marked "→ "
}

// selectorHintRe matches the key-hint row under a Pi selector.
var selectorHintRe = regexp.MustCompile(`^↑↓ navigate\b`)

// selectorScrollRe matches the "(3/12)" row a long selector shows.
var selectorScrollRe = regexp.MustCompile(`^\(\d+/\d+\)$`)

// selectorScreenLines is how much of the screen's tail is searched.
const selectorScreenLines = 40

// parseSelector reads the selector at the bottom of a screen: the option rows
// directly above the last "↑↓ navigate" hint, exactly one marked "→ ". A hint
// followed by more text than a closing rule is not live (the selector has
// scrolled into history), and an option list that cannot be read cleanly is
// no selector at all — Respond must not guess.
func parseSelector(screen string) *selectorMenu {
	lines := strings.Split(strings.ReplaceAll(tailLines(screen, selectorScreenLines), "\r", ""), "\n")
	hint := -1
	for i := len(lines) - 1; i >= 0; i-- {
		if selectorHintRe.MatchString(strings.TrimSpace(lines[i])) {
			hint = i
			break
		}
	}
	if hint < 0 {
		return nil
	}
	for _, l := range lines[hint+1:] {
		if t := strings.TrimSpace(l); t != "" && strings.Trim(t, "─") != "" {
			return nil
		}
	}
	i := hint - 1
	for i >= 0 && strings.TrimSpace(lines[i]) == "" {
		i--
	}
	if i >= 0 && selectorScrollRe.MatchString(strings.TrimSpace(lines[i])) {
		i--
	}
	var rows []string
	for ; i >= 0; i-- {
		t := strings.TrimSpace(lines[i])
		if t == "" {
			break
		}
		rows = append([]string{t}, rows...)
	}
	menu := &selectorMenu{Cursor: -1}
	for k, r := range rows {
		if rest, ok := strings.CutPrefix(r, "→ "); ok {
			if menu.Cursor >= 0 {
				return nil
			}
			menu.Cursor = k
			r = rest
		}
		menu.Options = append(menu.Options, strings.TrimSpace(r))
	}
	if len(menu.Options) < 2 || menu.Cursor < 0 {
		return nil
	}
	return menu
}

// ── observation ──────────────────────────────────────────────────────────────

// pendingObservation is one look at a session for a pending interaction.
type pendingObservation struct {
	st       blockState
	reported *blockedReport // the program's own blocked report, if any
	menu     *selectorMenu  // the selector on screen, if any
}

// observePending reads the tab's program status and screen. A session that is
// gone or no longer running is runtime.ErrSessionNotFound.
func (p *Provider) observePending(ctx context.Context, name string) (pendingObservation, error) {
	st, err := p.observe(ctx, name)
	if err != nil {
		return pendingObservation{}, err
	}
	if !st.exists || !st.running {
		return pendingObservation{}, runtime.ErrSessionNotFound
	}
	obs := pendingObservation{st: st}
	if ps, err := p.api.programStatus(ctx, st.b.SessionID, st.b.BlockID); err == nil {
		if r, ok := blockedFromStatus(ps, st.proc); ok {
			obs.reported = &r
		}
	}
	text, err := p.api.screenText(ctx, st.b.SessionID, st.b.BlockID)
	if err != nil {
		return pendingObservation{}, mapGone(err)
	}
	obs.menu = parseSelector(text)
	return obs, nil
}

// pendingFrom turns an observation into the interaction to report, or nil.
// The program's report decides; without one, a selector on screen does.
func pendingFrom(obs pendingObservation) *runtime.PendingInteraction {
	if r := obs.reported; r != nil {
		return pendingFromReport(*r, obs.menu)
	}
	if obs.menu != nil {
		return &runtime.PendingInteraction{
			RequestID: menuRequestID("", obs.menu),
			Kind:      pendingKindQuestion,
			Prompt:    "Choose an option",
			Options:   append([]string(nil), obs.menu.Options...),
			Metadata:  map[string]string{"source": pendingSourceScreen, "input": "select"},
		}
	}
	return nil
}

func pendingFromReport(r blockedReport, menu *selectorMenu) *runtime.PendingInteraction {
	pi := &runtime.PendingInteraction{Metadata: map[string]string{"source": pendingSourceStatus}}
	switch r.Kind {
	case "auth":
		pi.Kind = pendingKindAuth
		pi.Prompt = firstNonEmpty(r.Msg, "The program is waiting for a login")
	case "question":
		pi.Kind = pendingKindQuestion
		pi.Prompt = firstNonEmpty(r.Msg, "The program is waiting for an answer")
	default: // permission, or a program that did not say
		pi.Kind = pendingKindApproval
		pi.Prompt = firstNonEmpty(r.Msg, "The program is waiting for permission")
	}
	if r.Kind != "" {
		pi.Metadata["status_kind"] = r.Kind
	}
	if r.App != "" {
		pi.Metadata["app"] = r.App
	}
	switch {
	case pi.Kind == pendingKindAuth:
	case menu != nil:
		pi.Options = append([]string(nil), menu.Options...)
		pi.Metadata["input"] = "select"
	default:
		pi.Metadata["input"] = "text"
	}
	h := sha256.Sum256([]byte(r.Kind + "\x00" + r.Msg + "\x00" + r.UpdatedAt + "\x00" + strings.Join(pi.Options, "\x00")))
	pi.RequestID = fmt.Sprintf("rex-%x", h[:8])
	return pi
}

func menuRequestID(prefix string, m *selectorMenu) string {
	h := sha256.Sum256([]byte(prefix + "\x00" + strings.Join(m.Options, "\x00")))
	return fmt.Sprintf("rex-%x", h[:8])
}

func firstNonEmpty(vs ...string) string {
	for _, v := range vs {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

// Pending reports what the session is waiting on, or nil when it is not
// waiting. A session that is gone is runtime.ErrSessionNotFound; an
// unreachable Rex server is runtime.ErrRuntimeUnavailable (not "nothing
// pending").
func (p *Provider) Pending(name string) (*runtime.PendingInteraction, error) {
	obs, err := p.observePending(context.Background(), name)
	if err != nil {
		if isUnavailable(err) {
			return nil, fmt.Errorf("%w: %w", runtime.ErrRuntimeUnavailable, err)
		}
		return nil, err
	}
	return pendingFrom(obs), nil
}

// ── answering ────────────────────────────────────────────────────────────────

// approveLabels and denyLabels are the option labels approve and deny pick,
// in order of preference. Pi's confirmations offer Yes/No; its project-trust
// prompt is answered for this run only, never permanently.
var (
	approveLabels = []string{"Yes", "Trust (this session only)"}
	denyLabels    = []string{"No", "Do not trust (this session only)", "Cancel"}
)

// optionFor returns the index of the option the response picks. It fails
// (sending nothing) unless exactly one option matches.
func optionFor(menu *selectorMenu, response runtime.InteractionResponse) (int, error) {
	var want []string
	switch strings.TrimSpace(response.Action) {
	case respondApprove:
		want = approveLabels
	case respondDeny:
		want = denyLabels
	case respondSelect, respondText, "":
		want = []string{strings.TrimSpace(response.Text)}
	default:
		return -1, fmt.Errorf("%w: unknown action %q (use approve, deny, or select with the option label in text)", runtime.ErrInteractionActionUnavailable, response.Action)
	}
	for _, label := range want {
		if label == "" {
			continue
		}
		found := -1
		for i, o := range menu.Options {
			if o == label {
				if found >= 0 {
					return -1, fmt.Errorf("%w: option %q appears twice", runtime.ErrInteractionActionUnavailable, label)
				}
				found = i
			}
		}
		if found >= 0 {
			return found, nil
		}
	}
	return -1, fmt.Errorf("%w: no option matches %s %q (options: %s)", runtime.ErrInteractionActionUnavailable,
		response.Action, response.Text, strings.Join(menu.Options, " | "))
}

// Respond's verify polling; variables so tests can shrink them.
var (
	respondVerifyInterval = 250 * time.Millisecond
	respondVerifyTimeout  = 10 * time.Second
	respondCursorWait     = 2 * time.Second
)

// Respond answers the interaction the session is waiting on:
//
//   - a selector (any kind but auth): the option chosen by label — approve and
//     deny map to Yes/No (or the one-run trust choices), select takes the label
//     in Text — is reached with Up/Down, checked under the cursor, and taken
//     with Enter;
//   - a text input: Text is pasted and submitted with Enter;
//   - a login (auth): refused, so credentials never travel through the
//     session API.
//
// A response whose RequestID is no longer the pending one is refused, so an
// answer meant for one dialog never lands on the next. With nothing pending
// it returns nil. After answering it waits for the dialog to close and
// reports an error if it does not.
func (p *Provider) Respond(name string, response runtime.InteractionResponse) error {
	defer p.invalidateCleanup()()
	ctx := context.Background()
	lock := p.nameLock(name)
	lock.Lock()
	defer lock.Unlock()

	obs, err := p.observePending(ctx, name)
	if err != nil {
		return err
	}
	current := pendingFrom(obs)
	if current == nil {
		return nil // already answered
	}
	if response.RequestID != "" && response.RequestID != current.RequestID {
		return fmt.Errorf("rex: respond %q: pending interaction changed: expected %s, got %s", name, response.RequestID, current.RequestID)
	}
	b := obs.st.b
	switch {
	case current.Kind == pendingKindAuth:
		return fmt.Errorf("rex: respond %q: %w: the program is waiting for a login; answer it in the Rex app", name, runtime.ErrInteractionActionUnavailable)
	case obs.menu != nil:
		target, err := optionFor(obs.menu, response)
		if err != nil {
			return fmt.Errorf("rex: respond %q: %w", name, err)
		}
		if err := p.moveSelector(ctx, name, b, obs.menu, target); err != nil {
			return err
		}
		if err := p.api.key(ctx, b.SessionID, b.BlockID, enterKey); err != nil {
			return mapGone(err)
		}
	default:
		text := response.Text
		if strings.TrimSpace(text) == "" {
			return fmt.Errorf("rex: respond %q: %w: this dialog takes typed text (action text with text set)", name, runtime.ErrInteractionActionUnavailable)
		}
		if err := p.api.paste(ctx, b.SessionID, b.BlockID, text); err != nil {
			return mapGone(err)
		}
		time.Sleep(nudgeSubmitDelay)
		if err := p.api.key(ctx, b.SessionID, b.BlockID, enterKey); err != nil {
			return mapGone(err)
		}
	}
	return p.waitAnswered(ctx, name, current)
}

var (
	upKey   = buildPayload("arrow_up", nil, 0, "")
	downKey = buildPayload("arrow_down", nil, 0, "")
)

// moveSelector moves the cursor from menu.Cursor to target and confirms on
// screen that it is there before anything is taken.
func (p *Provider) moveSelector(ctx context.Context, name string, b binding, menu *selectorMenu, target int) error {
	key, n := downKey, target-menu.Cursor
	if n < 0 {
		key, n = upKey, -n
	}
	for i := 0; i < n; i++ {
		if err := p.api.key(ctx, b.SessionID, b.BlockID, key); err != nil {
			return mapGone(err)
		}
	}
	deadline := time.Now().Add(respondCursorWait)
	for {
		text, err := p.api.screenText(ctx, b.SessionID, b.BlockID)
		if err != nil {
			return mapGone(err)
		}
		now := parseSelector(text)
		if now != nil && now.Cursor == target && strings.Join(now.Options, "\x00") == strings.Join(menu.Options, "\x00") {
			return nil
		}
		if !time.Now().Before(deadline) {
			return fmt.Errorf("rex: respond %q: the cursor did not reach %q; nothing was chosen", name, menu.Options[target])
		}
		time.Sleep(respondVerifyInterval / 5)
	}
}

// waitAnswered polls until the answered interaction is no longer the pending
// one. It never re-sends.
func (p *Provider) waitAnswered(ctx context.Context, name string, answered *runtime.PendingInteraction) error {
	deadline := time.Now().Add(respondVerifyTimeout)
	for time.Now().Before(deadline) {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(respondVerifyInterval):
		}
		obs, err := p.observePending(ctx, name)
		if errors.Is(err, runtime.ErrSessionNotFound) {
			return nil // the program ended (e.g. "Do not trust" exits)
		}
		if err != nil {
			continue
		}
		if next := pendingFrom(obs); next == nil || next.RequestID != answered.RequestID {
			return nil
		}
	}
	return fmt.Errorf("rex: respond %q: the dialog did not close within %s of the answer", name, respondVerifyTimeout)
}
