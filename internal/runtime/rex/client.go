package rex

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"time"
)

// DefaultBin is where the Rex app ships its command-line client on macOS. It is
// not on a normal PATH and its path contains spaces, so the provider always runs
// it by absolute path and never through a shell.
const DefaultBin = "/Applications/Rex.app/Contents/Helpers/Rex Server.rex/Contents/MacOS/rex"

// BinEnvVar overrides the Rex CLI path.
const BinEnvVar = "PC_REX_BIN"

// ServerEnvVar overrides the Rex server address the CLI talks to (passed on as
// REX_SERVER). Empty keeps the CLI's own discovery of the local server.
const ServerEnvVar = "PC_REX_SERVER"

// defaultCallTimeout bounds one CLI invocation. Rex answers local calls in tens
// of milliseconds; the bound exists so a wedged server can never hang a
// reconcile tick.
const defaultCallTimeout = 10 * time.Second

// Exit codes the Rex CLI uses (verified against rex 1.0.1, API revision 31).
const (
	exitNotFound    = 3 // the session, window or block named does not exist
	exitUnavailable = 4 // no server is running and autostart is off
)

// ErrServerUnavailable reports that no Rex server answered. The provider never
// starts or stops a Rex server on its own (REX_AUTOSTART=0 on every call), so
// this surfaces to the operator instead of being healed.
var ErrServerUnavailable = errors.New("rex server is not running (start the Rex app; plasma city never starts or stops it)")

// errNotFound is the Rex "no such session/block" answer. The provider maps it to
// runtime.ErrSessionNotFound or to an idempotent no-op depending on the op.
var errNotFound = errors.New("rex: not found")

// apiCaller is the seam between the provider and Rex. Production uses
// cliCaller (the rex binary); tests substitute an in-memory fake server.
type apiCaller interface {
	// call invokes one Rex API method with params encoded as JSON and decodes
	// the JSON reply into out (out may be nil). It returns
	// ErrServerUnavailable when no server answers and an error wrapping
	// errNotFound when Rex reports the target missing.
	call(ctx context.Context, method string, params any, out any) error
	// killSession ends one session by full ID. (The session.destroy API
	// method requires an attached connection, which a one-shot CLI call
	// does not have, so this goes through `rex kill <id>`.)
	killSession(ctx context.Context, sessionID string) error
}

// cliCaller runs `rex api call <method> -` with the JSON params on stdin, so no
// parameter (block text, environment) ever appears in a process argv.
type cliCaller struct {
	bin     string
	server  string
	timeout time.Duration
}

func newCLICaller() *cliCaller {
	bin := strings.TrimSpace(os.Getenv(BinEnvVar))
	if bin == "" {
		bin = DefaultBin
	}
	return &cliCaller{bin: bin, server: strings.TrimSpace(os.Getenv(ServerEnvVar)), timeout: defaultCallTimeout}
}

// rexStatusRe extracts the structured rejection code from a Rex CLI error line,
// e.g. "... (status=404 code=not_found)".
var rexStatusRe = regexp.MustCompile(`status=(\d{3}) code=([a-z_]+)`)

// cliEnv is the deliberately small environment handed to the Rex CLI: enough to
// find the user's local server and nothing that could steer it elsewhere.
// REX_AUTOSTART=0 is the hard rule — the provider never launches a server.
func (c *cliCaller) cliEnv() []string {
	env := []string{"REX_AUTOSTART=0", "PATH=/usr/bin:/bin:/usr/sbin:/sbin"}
	for _, k := range []string{"HOME", "USER", "LOGNAME", "TMPDIR"} {
		if v := os.Getenv(k); v != "" {
			env = append(env, k+"="+v)
		}
	}
	if c.server != "" {
		env = append(env, "REX_SERVER="+c.server)
	}
	return env
}

func (c *cliCaller) call(ctx context.Context, method string, params any, out any) error {
	if params == nil {
		params = map[string]any{}
	}
	payload, err := json.Marshal(params)
	if err != nil {
		return fmt.Errorf("rex %s: encode params: %w", method, err)
	}
	if _, err := os.Stat(c.bin); err != nil {
		return fmt.Errorf("%w: rex CLI not found at %q (set %s)", ErrServerUnavailable, c.bin, BinEnvVar)
	}
	timeout := c.timeout
	if timeout <= 0 {
		timeout = defaultCallTimeout
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, c.bin, "--autostart=false", "api", "call", method, "-")
	cmd.Env = c.cliEnv()
	cmd.Stdin = bytes.NewReader(payload)
	var stdout, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	runErr := cmd.Run()
	if runErr != nil {
		return classifyCLIError(method, runErr, stderr.String(), ctx.Err())
	}
	if out == nil {
		return nil
	}
	if err := json.Unmarshal(stdout.Bytes(), out); err != nil {
		return fmt.Errorf("rex %s: decode reply: %w", method, err)
	}
	return nil
}

func (c *cliCaller) killSession(ctx context.Context, sessionID string) error {
	if !strings.HasPrefix(sessionID, "session:") {
		// Never let a label or an ID suffix reach `rex kill`: it resolves
		// those too, and could pick a session that is not ours.
		return fmt.Errorf("rex kill: refusing non-ID target %q", sessionID)
	}
	if _, err := os.Stat(c.bin); err != nil {
		return fmt.Errorf("%w: rex CLI not found at %q (set %s)", ErrServerUnavailable, c.bin, BinEnvVar)
	}
	timeout := c.timeout
	if timeout <= 0 {
		timeout = defaultCallTimeout
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, c.bin, "--autostart=false", "kill", sessionID)
	cmd.Env = c.cliEnv()
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		return classifyCLIError("kill", err, stderr.String(), ctx.Err())
	}
	return nil
}

// classifyCLIError turns a failed CLI run into a provider error. Rex error text
// can echo request content, so only the method name and the structured
// rejection code are kept — never the raw stderr.
func classifyCLIError(method string, runErr error, stderr string, ctxErr error) error {
	if ctxErr != nil {
		return fmt.Errorf("rex %s: %w", method, ctxErr)
	}
	code := -1
	var exitErr *exec.ExitError
	if errors.As(runErr, &exitErr) {
		code = exitErr.ExitCode()
	}
	rejection := ""
	if m := rexStatusRe.FindStringSubmatch(stderr); m != nil {
		rejection = m[2]
	}
	switch {
	case code == exitUnavailable:
		return fmt.Errorf("rex %s: %w", method, ErrServerUnavailable)
	case code == exitNotFound || rejection == "not_found" || rejection == "session_not_found":
		return fmt.Errorf("rex %s: %w", method, errNotFound)
	case rejection != "":
		return fmt.Errorf("rex %s: rejected (code=%s, exit %d)", method, rejection, code)
	default:
		return fmt.Errorf("rex %s: failed (exit %d)", method, code)
	}
}

// ── typed Rex API surface ────────────────────────────────────────────────────

// Wire types: only the fields the provider reads. Rex adds fields over time;
// encoding/json ignores the rest.

type sessionSummary struct {
	SessionID string `json:"session_id"`
	Label     string `json:"label"`
}

type blockSummary struct {
	BlockID   string `json:"block_id"`
	Label     string `json:"label"`
	Placement string `json:"placement"`
	WindowID  string `json:"window_id"`
	Owner     string `json:"owner"`
}

type procInfo struct {
	PID  int    `json:"pid"`
	Name string `json:"name"`
	Path string `json:"path"`
	Cwd  string `json:"cwd"`
}

type exitInfo struct {
	ExitCode int    `json:"exit_code"`
	Error    string `json:"error"`
}

type processReply struct {
	LastExit   *exitInfo  `json:"last_exit"`
	Child      *procInfo  `json:"child"`
	Foreground *procInfo  `json:"foreground"`
	Ancestors  []procInfo `json:"ancestors"`
}

// running reports whether the block's own program is still running. Rex keeps a
// block open after its program exits (exit.on_completion=false), and last_exit
// is the only discriminator between "running" and "finished".
func (p processReply) running() bool { return p.LastExit == nil && p.Child != nil && p.Child.PID > 0 }

type statusOwner struct {
	PID  int    `json:"pid"`
	Name string `json:"name"`
}

type statusRecord struct {
	ID    string `json:"id"`
	State string `json:"state"`
	Kind  string `json:"kind"`
	App   string `json:"app"`
	// EffectiveApp is app, or the nearest parent record's app.
	EffectiveApp string `json:"effective_app"`
	// Msg is the report's one-line message, already decoded from base64 by
	// Rex. It comes from the program: show it as plain text, never act on it.
	Msg       string       `json:"msg"`
	UpdatedAt string       `json:"updated_at"`
	Owner     *statusOwner `json:"owner"`
}

type programStatusReply struct {
	Records []statusRecord `json:"records"`
}

type modeInfo struct {
	Name   string `json:"name"`
	Number int    `json:"number"`
	ANSI   bool   `json:"ansi"`
	Set    bool   `json:"set"`
}

type modesReply struct {
	Screen string     `json:"screen"`
	Modes  []modeInfo `json:"modes"`
}

type formatReply struct {
	Content string `json:"content"`
	ID      *int   `json:"id"`
}

type sizeReply struct {
	Owner   *string           `json:"owner"`
	Desired []json.RawMessage `json:"desired"`
}

// rexAPI wraps an apiCaller with the handful of typed Rex calls the provider
// uses. Every call addresses a session and block by full server-issued ID —
// labels are not unique in Rex and are never used to pick a target.
type rexAPI struct{ c apiCaller }

func (a rexAPI) listSessions(ctx context.Context) ([]sessionSummary, error) {
	var out struct {
		Sessions []sessionSummary `json:"sessions"`
	}
	err := a.c.call(ctx, "session.list", nil, &out)
	return out.Sessions, err
}

func (a rexAPI) createSession(ctx context.Context, label string) (string, error) {
	var out struct {
		SessionID string `json:"session_id"`
	}
	if err := a.c.call(ctx, "session.create", map[string]any{"label": label}, &out); err != nil {
		return "", err
	}
	if out.SessionID == "" {
		return "", fmt.Errorf("rex session.create: reply had no session_id")
	}
	return out.SessionID, nil
}

func (a rexAPI) listBlocks(ctx context.Context, sessionID string) ([]blockSummary, error) {
	var out struct {
		Blocks []blockSummary `json:"blocks"`
	}
	err := a.c.call(ctx, "session.list_blocks", map[string]any{"session_id": sessionID}, &out)
	return out.Blocks, err
}

// terminalOptions is the com.superlogical.terminal.shell flavor's options
// object. Fields are emitted only when set.
type terminalOptions struct {
	Shell   string         `json:"shell,omitempty"`
	Login   *bool          `json:"login,omitempty"`
	Command []string       `json:"command,omitempty"`
	Cwd     string         `json:"cwd,omitempty"`
	Env     map[string]any `json:"env,omitempty"`
	Exit    map[string]any `json:"exit,omitempty"`
}

// newWindow creates one window holding one terminal block and returns the
// block's ID. focus=false keeps the human's current tab in front.
func (a rexAPI) newWindow(ctx context.Context, sessionID, label string, opts terminalOptions) (windowID, blockID string, err error) {
	params := map[string]any{
		"session_id":   sessionID,
		"focus":        false,
		"window_label": label,
		"layout": map[string]any{"block": map[string]any{
			"flavor":  "com.superlogical.terminal.shell",
			"label":   label,
			"options": opts,
		}},
	}
	var out struct {
		WindowID string   `json:"window_id"`
		BlockIDs []string `json:"block_ids"`
	}
	if err := a.c.call(ctx, "session.new_window", params, &out); err != nil {
		return "", "", err
	}
	if len(out.BlockIDs) != 1 || out.BlockIDs[0] == "" {
		return "", "", fmt.Errorf("rex session.new_window: expected one block id, got %d", len(out.BlockIDs))
	}
	return out.WindowID, out.BlockIDs[0], nil
}

// splitBeside creates a block in a split next to anchor (in the same tab) and
// returns its ID. Relaunch uses it to put a new program where the old one was.
func (a rexAPI) splitBeside(ctx context.Context, sessionID, anchorBlockID, label string, opts terminalOptions) (string, error) {
	params := map[string]any{
		"session_id": sessionID,
		"anchor_id":  anchorBlockID,
		"direction":  "horizontal",
		"side":       "after",
		"focus":      false,
		"layout": map[string]any{"block": map[string]any{
			"flavor":  "com.superlogical.terminal.shell",
			"label":   label,
			"options": opts,
		}},
	}
	var out struct {
		BlockIDs []string `json:"block_ids"`
	}
	if err := a.c.call(ctx, "session.new_split", params, &out); err != nil {
		return "", err
	}
	if len(out.BlockIDs) != 1 || out.BlockIDs[0] == "" {
		return "", fmt.Errorf("rex session.new_split: expected one block id, got %d", len(out.BlockIDs))
	}
	return out.BlockIDs[0], nil
}

func (a rexAPI) killSession(ctx context.Context, sessionID string) error {
	return a.c.killSession(ctx, sessionID)
}

// write types raw text into the block (no paste markers).
func (a rexAPI) write(ctx context.Context, sessionID, blockID, text string) error {
	return a.blockMethod(ctx, sessionID, blockID, "write", map[string]any{"data": text}, nil)
}

func (a rexAPI) closeBlock(ctx context.Context, sessionID, blockID string) error {
	return a.c.call(ctx, "block.close", map[string]any{"session_id": sessionID, "block_id": blockID}, nil)
}

func (a rexAPI) focusBlock(ctx context.Context, sessionID, blockID string) error {
	return a.c.call(ctx, "session.focus_block", map[string]any{"session_id": sessionID, "block_id": blockID}, nil)
}

func (a rexAPI) blockMethod(ctx context.Context, sessionID, blockID, method string, args any, out any) error {
	params := map[string]any{"session_id": sessionID, "block_id": blockID, "method": method}
	if args != nil {
		params["args"] = args
	}
	return a.c.call(ctx, "block.method", params, out)
}

func (a rexAPI) process(ctx context.Context, sessionID, blockID string) (processReply, error) {
	var out processReply
	err := a.blockMethod(ctx, sessionID, blockID, "process", nil, &out)
	return out, err
}

func (a rexAPI) programStatus(ctx context.Context, sessionID, blockID string) (programStatusReply, error) {
	var out programStatusReply
	err := a.blockMethod(ctx, sessionID, blockID, "program_status", nil, &out)
	return out, err
}

func (a rexAPI) modes(ctx context.Context, sessionID, blockID string) (modesReply, error) {
	var out modesReply
	err := a.blockMethod(ctx, sessionID, blockID, "modes", nil, &out)
	return out, err
}

func (a rexAPI) size(ctx context.Context, sessionID, blockID string) (sizeReply, error) {
	var out sizeReply
	err := a.blockMethod(ctx, sessionID, blockID, "size", nil, &out)
	return out, err
}

// screenText returns the block's screen and scrollback as plain text with
// trailing spaces trimmed. It caps the reply so a huge scrollback cannot blow
// up one JSON response; the rest is not needed for a tail read.
func (a rexAPI) screenText(ctx context.Context, sessionID, blockID string) (string, error) {
	var out formatReply
	err := a.blockMethod(ctx, sessionID, blockID, "format", map[string]any{"format": "text", "trim": true}, &out)
	return out.Content, err
}

func (a rexAPI) clear(ctx context.Context, sessionID, blockID string) error {
	return a.blockMethod(ctx, sessionID, blockID, "clear", nil, nil)
}

// paste delivers text as one paste event. A program with bracketed paste on
// receives it wrapped in paste markers, so embedded newlines do not submit.
func (a rexAPI) paste(ctx context.Context, sessionID, blockID, text string) error {
	return a.c.call(ctx, "block.event", map[string]any{
		"session_id": sessionID, "block_id": blockID,
		"event": map[string]any{"type": "paste", "payload": map[string]any{"text": text}},
	}, nil)
}

// key sends one key press straight to the block (bypassing Lua key bindings).
func (a rexAPI) key(ctx context.Context, sessionID, blockID string, payload keyPayload) error {
	return a.c.call(ctx, "block.event", map[string]any{
		"session_id": sessionID, "block_id": blockID,
		"event": map[string]any{"type": "key", "payload": payload},
	}, nil)
}
