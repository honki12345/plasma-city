// Package rex implements runtime.Provider on top of Rex
// (https://www.superlogical.com/rex), Superlogical's terminal multiplexer.
//
// Model (mirrors herdr's): one Rex session per city, labeled "PC <city>", and
// one window ("tab") holding one terminal block per agent. The provider talks
// to the user's already-running Rex server through the rex CLI's JSON API with
// REX_AUTOSTART=0 on every call: it never starts, stops or reconfigures the
// server, and when no server is running it refuses to start agents with
// ErrServerUnavailable instead.
//
// Ownership is by recorded ID only. The provider remembers the session ID it
// created and the block ID of every agent it launched (in its state dir) and
// never looks up, reads, types into or closes anything else — the human's own
// Rex sessions are invisible to it. Labels are cosmetic; Rex does not keep them
// unique.
package rex

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/honki12345/plasma-city/internal/execgrace"
	"github.com/honki12345/plasma-city/internal/runtime"
)

// Config configures a Rex provider.
type Config struct {
	// CityName labels the city's Rex session ("PC <CityName>").
	CityName string
	// StateDir holds the provider's private state: the owned session ID,
	// block bindings, the metadata sidecar and launch files. A per-user temp
	// fallback is used when empty.
	StateDir string
	// CityRoot is the launch directory for sessions with no WorkDir.
	CityRoot string
	// SetupTimeout bounds each pre_start/session_setup command.
	SetupTimeout time.Duration
	// SetupMaxTimeout enables the activity-aware pre_start budget.
	SetupMaxTimeout time.Duration
	// Bin is the rex CLI path; empty uses $PC_REX_BIN, then DefaultBin.
	Bin string
	// Server is passed to the CLI as REX_SERVER; empty uses $PC_REX_SERVER,
	// then the CLI's own discovery of the user's local server.
	Server string
	// LabelPrefix starts the city's Rex session label ("<prefix> <city>").
	// Empty uses $PC_REX_SESSION_PREFIX, then "PC". Test harnesses set
	// "PC test" so their sessions are told apart from real cities at a
	// glance. Cosmetic only: sessions are still addressed by recorded ID.
	LabelPrefix string

	// caller replaces the rex CLI (tests use an in-memory fake Rex).
	caller apiCaller
}

// Provider is the Rex runtime provider.
type Provider struct {
	api             rexAPI
	cityName        string
	labelPrefix     string
	stateDir        string
	cityRoot        string
	setupTimeout    time.Duration
	setupMaxTimeout time.Duration

	sessMu sync.Mutex // serializes find-or-create of the city's Rex session

	namesMu sync.Mutex
	names   map[string]*sync.Mutex // per-session-name lifecycle locks

	act      activitySampler
	mutation atomic.Uint64 // invalidates in-flight cleanup observations
}

const defaultSetupTimeout = 10 * time.Second

var (
	_ runtime.Provider                  = (*Provider)(nil)
	_ runtime.ServerLifecycleProvider   = (*Provider)(nil)
	_ runtime.IdleWaitProvider          = (*Provider)(nil)
	_ runtime.IdleSnapshotProvider      = (*Provider)(nil)
	_ runtime.ImmediateNudgeProvider    = (*Provider)(nil)
	_ runtime.DialogProvider            = (*Provider)(nil)
	_ runtime.RelaunchProvider          = (*Provider)(nil)
	_ runtime.LivenessObserver          = (*Provider)(nil)
	_ runtime.DeadRuntimeSessionChecker = (*Provider)(nil)
)

// New builds a Rex provider. It does not contact Rex.
func New(cfg Config) *Provider {
	caller := cfg.caller
	if caller == nil {
		cli := newCLICaller()
		if strings.TrimSpace(cfg.Bin) != "" {
			cli.bin = strings.TrimSpace(cfg.Bin)
		}
		if strings.TrimSpace(cfg.Server) != "" {
			cli.server = strings.TrimSpace(cfg.Server)
		}
		caller = cli
	}
	city := strings.TrimSpace(cfg.CityName)
	if city == "" {
		city = "default"
	}
	stateDir := cfg.StateDir
	if stateDir == "" {
		stateDir = filepath.Join(os.TempDir(), fmt.Sprintf("pc-rex-%d", os.Geteuid()), pathSegment(city))
	}
	setup := cfg.SetupTimeout
	if setup <= 0 {
		setup = defaultSetupTimeout
	}
	prefix := strings.TrimSpace(cfg.LabelPrefix)
	if prefix == "" {
		prefix = strings.TrimSpace(os.Getenv(LabelPrefixEnvVar))
	}
	if prefix == "" {
		prefix = defaultLabelPrefix
	}
	return &Provider{
		api:             rexAPI{c: caller},
		cityName:        city,
		labelPrefix:     prefix,
		stateDir:        stateDir,
		cityRoot:        cfg.CityRoot,
		setupTimeout:    setup,
		setupMaxTimeout: cfg.SetupMaxTimeout,
		names:           make(map[string]*sync.Mutex),
	}
}

// LabelPrefixEnvVar overrides the session label prefix (default "PC").
const LabelPrefixEnvVar = "PC_REX_SESSION_PREFIX"

const defaultLabelPrefix = "PC"

// SessionLabel is the Rex session label this provider gives its city.
func (p *Provider) SessionLabel() string { return p.labelPrefix + " " + p.cityName }

func (p *Provider) nameLock(name string) *sync.Mutex {
	p.namesMu.Lock()
	defer p.namesMu.Unlock()
	m, ok := p.names[name]
	if !ok {
		m = &sync.Mutex{}
		p.names[name] = m
	}
	return m
}

func isNotFound(err error) bool    { return errors.Is(err, errNotFound) }
func isUnavailable(err error) bool { return errors.Is(err, ErrServerUnavailable) }

// ── city session ─────────────────────────────────────────────────────────────

// ensureSession returns the ID of the city's Rex session, creating it when the
// recorded one is gone. It never adopts a session by label.
func (p *Provider) ensureSession(ctx context.Context) (string, error) {
	p.sessMu.Lock()
	defer p.sessMu.Unlock()
	rec, ok, err := p.loadSessionRecord()
	if err != nil {
		return "", err
	}
	if ok {
		sessions, err := p.api.listSessions(ctx)
		if err != nil {
			return "", err
		}
		for _, s := range sessions {
			if s.SessionID == rec.SessionID {
				return rec.SessionID, nil
			}
		}
		// The session was closed (by the user, or a server reset). Everything
		// bound to it is gone with it.
		_ = p.clearSessionRecord()
	}
	id, err := p.api.createSession(ctx, p.SessionLabel())
	if err != nil {
		return "", err
	}
	if err := p.saveSessionRecord(sessionRecord{SessionID: id, Label: p.SessionLabel()}); err != nil {
		return "", fmt.Errorf("recording rex session: %w", err)
	}
	return id, nil
}

// ConfigureServer checks that a Rex server is reachable. It never starts one.
func (p *Provider) ConfigureServer() error {
	_, err := p.api.listSessions(context.Background())
	return err
}

// OwnedSessionID returns the Rex session ID this provider recorded, if any.
func (p *Provider) OwnedSessionID() (string, bool, error) {
	rec, ok, err := p.loadSessionRecord()
	return rec.SessionID, ok, err
}

// CloseOwnedSession closes the city's recorded Rex session outright, blocks
// and all, and forgets it. Unlike TeardownServer it does not wait for the
// session to be empty: it is for harnesses that own a throwaway city and
// must leave nothing behind, even after a failed run. It addresses only the
// recorded session ID and never touches the server or any other session.
// It reports whether a live session was closed.
func (p *Provider) CloseOwnedSession(ctx context.Context) (bool, error) {
	defer p.invalidateCleanup()()
	p.sessMu.Lock()
	defer p.sessMu.Unlock()
	rec, ok, err := p.loadSessionRecord()
	if err != nil || !ok {
		return false, err
	}
	sessions, err := p.api.listSessions(ctx)
	if err != nil {
		return false, err
	}
	open := false
	for _, s := range sessions {
		if s.SessionID == rec.SessionID {
			open = true
			break
		}
	}
	if open {
		if err := p.api.killSession(ctx, rec.SessionID); err != nil && !isNotFound(err) {
			return false, err
		}
	}
	if bs, err := p.allBindings(); err == nil {
		for _, b := range bs {
			_ = p.removeBinding(b.Name)
			_ = p.clearMeta(b.Name)
		}
	}
	return open, p.clearSessionRecord()
}

// SessionLabels lists the labels of the open Rex sessions whose label starts
// with prefix. Only labels are returned — never IDs or contents — so a harness
// can prove its own sessions are gone without addressing anyone else's.
func (p *Provider) SessionLabels(ctx context.Context, prefix string) ([]string, error) {
	sessions, err := p.api.listSessions(ctx)
	if err != nil {
		return nil, err
	}
	var out []string
	for _, s := range sessions {
		if strings.HasPrefix(s.Label, prefix) {
			out = append(out, s.Label)
		}
	}
	return out, nil
}

// TeardownServer runs after every session of the city has been stopped. It
// closes the city's own Rex session when no block is left in it, and never
// touches the Rex server itself or any other session.
func (p *Provider) TeardownServer() error {
	defer p.invalidateCleanup()()
	ctx := context.Background()
	p.sessMu.Lock()
	defer p.sessMu.Unlock()
	rec, ok, err := p.loadSessionRecord()
	if err != nil || !ok {
		return err
	}
	blocks, err := p.api.listBlocks(ctx, rec.SessionID)
	switch {
	case isNotFound(err):
		return p.clearSessionRecord()
	case isUnavailable(err):
		return nil // nothing to tear down on a server that is not running
	case err != nil:
		return err
	}
	if len(blocks) > 0 {
		return nil // something still runs there; leave it
	}
	if err := p.api.killSession(ctx, rec.SessionID); err != nil && !isNotFound(err) {
		return err
	}
	return p.clearSessionRecord()
}

// ── resolving a session name to its block ────────────────────────────────────

// blockState is one observation of a bound block.
type blockState struct {
	b       binding
	exists  bool // the block is still open in Rex
	running bool // its program is still the one we launched and still running
	proc    processReply
}

// observe resolves name through its binding and reads the block's process.
// A missing binding or a block Rex no longer has reports exists=false with a
// nil error; a stale binding is removed. A server or transport failure is an
// error.
func (p *Provider) observe(ctx context.Context, name string) (blockState, error) {
	b, ok, err := p.loadBinding(name)
	if err != nil || !ok {
		return blockState{}, err
	}
	proc, err := p.api.process(ctx, b.SessionID, b.BlockID)
	if isNotFound(err) {
		_ = p.removeBinding(name)
		return blockState{b: b}, nil
	}
	if err != nil {
		return blockState{b: b}, err
	}
	st := blockState{b: b, exists: true, proc: proc, running: proc.running()}
	if st.running && b.ChildPID > 0 && proc.Child.PID != b.ChildPID {
		// Same block ID, different program: a restored layout or someone
		// else's restart. It is not the incarnation we launched.
		st.running = false
	}
	return st, nil
}

// ── Provider core ────────────────────────────────────────────────────────────

// Start launches the agent in a new tab of the city's Rex session.
func (p *Provider) Start(ctx context.Context, name string, cfg runtime.Config) error {
	defer p.invalidateCleanup()()
	lock := p.nameLock(name)
	lock.Lock()
	defer lock.Unlock()

	// Refuse before touching anything when Rex is not running: no staging,
	// no pre_start, no half-made session.
	if _, err := p.api.listSessions(ctx); err != nil {
		return fmt.Errorf("rex: start %q: %w", name, err)
	}
	st, err := p.observe(ctx, name)
	if err != nil {
		return fmt.Errorf("rex: start %q: %w", name, err)
	}
	if st.running {
		return runtime.ErrSessionExists
	}
	if st.exists {
		// The previous program exited and its block was kept open for its
		// last screen. It is ours (bound by ID); close it before relaunching.
		if err := p.api.closeBlock(ctx, st.b.SessionID, st.b.BlockID); err != nil && !isNotFound(err) {
			return fmt.Errorf("rex: closing exited block of %q: %w", name, err)
		}
		_ = p.removeBinding(name)
	}

	if err := runtime.StageSessionWorkDir(cfg); err != nil {
		return fmt.Errorf("rex: staging workdir for %q: %w", name, err)
	}
	if err := p.runPreStart(ctx, cfg); err != nil {
		return fmt.Errorf("rex: running pre_start: %w", err)
	}
	workDir, err := effectiveWorkDir(cfg, p.cityRoot)
	if err != nil {
		return fmt.Errorf("rex: start %q: %w", name, err)
	}
	if err := p.seedMetaFromEnv(name, cfg.Env); err != nil {
		return fmt.Errorf("rex: seed session metadata for %q: %w", name, err)
	}
	_ = p.RemoveMeta(name, metaStartupUnconfirmed)

	b, err := p.launch(ctx, name, cfg, workDir, nil)
	if err != nil {
		return fmt.Errorf("rex: start %q: %w", name, err)
	}
	return p.afterLaunch(ctx, name, cfg, b)
}

// launch creates the agent's block — a new tab, or, when replace is set, a
// block taking the replaced block's place in its tab — and records the binding.
func (p *Provider) launch(ctx context.Context, name string, cfg runtime.Config, workDir string, replace *binding) (binding, error) {
	script, cleanup, err := p.writeLaunchScript(name, cfg)
	if err != nil {
		return binding{}, fmt.Errorf("staging launch script: %w", err)
	}
	opts := blockOptions(script, workDir)
	label := tabLabel(name, cfg.Env)

	var b binding
	if replace != nil {
		blockID, err := p.api.splitBeside(ctx, replace.SessionID, replace.BlockID, label, opts)
		if err != nil {
			cleanup()
			return binding{}, err
		}
		b = binding{Name: name, SessionID: replace.SessionID, WindowID: replace.WindowID, BlockID: blockID}
	} else {
		var windowID, blockID string
		for attempt := 0; ; attempt++ {
			sessionID, err := p.ensureSession(ctx)
			if err != nil {
				cleanup()
				return binding{}, err
			}
			windowID, blockID, err = p.api.newWindow(ctx, sessionID, label, opts)
			if isNotFound(err) && attempt == 0 {
				// The session closed between the check and the create.
				p.sessMu.Lock()
				_ = p.clearSessionRecord()
				p.sessMu.Unlock()
				continue
			}
			if err != nil {
				cleanup()
				return binding{}, err
			}
			b = binding{Name: name, SessionID: sessionID, WindowID: windowID, BlockID: blockID}
			break
		}
	}
	b.WorkDir = workDir
	b.CreatedAt = time.Now().UTC()
	p.waitLaunched(ctx, b, script)
	cleanup() // normally already gone: the script deletes itself first
	if proc, err := p.api.process(ctx, b.SessionID, b.BlockID); err == nil && proc.Child != nil {
		b.ChildPID = proc.Child.PID
	}
	if err := p.saveBinding(b); err != nil {
		// An unrecorded block would be invisible to Stop: close it now.
		_ = p.api.closeBlock(ctx, b.SessionID, b.BlockID)
		cleanup()
		return binding{}, fmt.Errorf("recording block binding: %w", err)
	}
	p.act.forget(name)
	return b, nil
}

// launchLandWait bounds the wait for a new block to actually run its launch
// script. Rex first starts its own helper process in the block and only then
// the user's login shell and the script, so right after session.new_window the
// block's process is not yet ours.
const launchLandWait = 15 * time.Second

// waitLaunched waits until the launch script has started — it deletes itself
// as its first instruction — or the block's program has already exited.
// Best-effort: on timeout Start proceeds and later checks report what they
// see.
func (p *Provider) waitLaunched(ctx context.Context, b binding, script string) {
	deadline := time.Now().Add(launchLandWait)
	for time.Now().Before(deadline) {
		if _, err := os.Stat(script); errors.Is(err, os.ErrNotExist) {
			return
		}
		if proc, err := p.api.process(ctx, b.SessionID, b.BlockID); err != nil || proc.LastExit != nil {
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(launchPollInterval):
		}
	}
}

var launchPollInterval = 50 * time.Millisecond

// startupReadyTimeout bounds the wait for a fresh agent's input prompt before
// the startup nudge is delivered anyway.
const startupReadyTimeout = 60 * time.Second

// metaStartupUnconfirmed records that this life's startup nudge could not be
// confirmed delivered (machine-visible, like herdr's marker).
const metaStartupUnconfirmed = "PC_REX_STARTUP_DELIVERY_UNCONFIRMED"

// afterLaunch runs the post-launch orchestration shared by Start and Relaunch:
// startup dialogs, the died-during-startup check, readiness, session_setup and
// the startup nudge.
func (p *Provider) afterLaunch(ctx context.Context, name string, cfg runtime.Config, b binding) error {
	if runtime.ShouldAcceptStartupDialogs(cfg) {
		if err := p.DismissKnownDialogs(ctx, name, runtime.StartupDialogTimeout()); err != nil {
			fmt.Fprintf(os.Stderr, "rex: startup dialogs for %q: %v\n", name, err) //nolint:errcheck // best-effort diagnostic
		}
	}
	if cfg.Lifecycle != runtime.LifecycleOneShot {
		if st, err := p.observe(ctx, name); err == nil && st.exists && !st.running {
			_ = p.api.closeBlock(ctx, b.SessionID, b.BlockID)
			_ = p.removeBinding(name)
			_ = p.clearMeta(name)
			code := -1
			if st.proc.LastExit != nil {
				code = st.proc.LastExit.ExitCode
			}
			return fmt.Errorf("rex: start %q (%s): %w (exit %d)", name, describeLaunch(cfg), runtime.ErrSessionDiedDuringStartup, code)
		}
	}
	nudge := startupNudgeText(cfg)
	if nudge == "" && !hasSessionSetup(cfg) {
		return nil
	}
	if cfg.ReadyDelayMs > 0 {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(time.Duration(cfg.ReadyDelayMs) * time.Millisecond):
		}
	}
	idleErr := p.WaitForIdle(ctx, name, startupReadyTimeout)
	p.runSessionSetup(ctx, name, cfg, os.Stderr)
	if nudge != "" {
		if err := p.Nudge(name, runtime.TextContent(nudge)); err != nil {
			detail := fmt.Sprintf("%s block=%s idle_wait=%v: %v", time.Now().UTC().Format(time.RFC3339), b.BlockID, idleErr, err)
			_ = p.SetMeta(name, metaStartupUnconfirmed, detail)
			fmt.Fprintf(os.Stderr, "rex: startup nudge for %q not delivered: %v\n", name, err) //nolint:errcheck // best-effort diagnostic
		}
	}
	return nil
}

// Relaunch restarts the agent inside its existing tab: a new block takes the
// old block's place in the same window (Rex cannot respawn a block), the old
// one is closed, and staging, pre_start and metadata are left as they are.
func (p *Provider) Relaunch(ctx context.Context, name string, cfg runtime.Config) error {
	defer p.invalidateCleanup()()
	lock := p.nameLock(name)
	lock.Lock()
	defer lock.Unlock()
	st, err := p.observe(ctx, name)
	if err != nil {
		return fmt.Errorf("rex: relaunch %q: %w", name, err)
	}
	if !st.exists {
		return fmt.Errorf("rex: relaunch %q: %w", name, runtime.ErrSessionNotFound)
	}
	old := st.b
	workDir := old.WorkDir
	if workDir == "" {
		if workDir, err = effectiveWorkDir(cfg, p.cityRoot); err != nil {
			return fmt.Errorf("rex: relaunch %q: %w", name, err)
		}
	}
	_ = p.RemoveMeta(name, metaStartupUnconfirmed)
	b, err := p.launch(ctx, name, cfg, workDir, &old)
	if err != nil {
		return fmt.Errorf("rex: relaunch %q: %w", name, err)
	}
	if err := p.api.closeBlock(ctx, old.SessionID, old.BlockID); err != nil && !isNotFound(err) {
		fmt.Fprintf(os.Stderr, "rex: closing replaced block of %q: %v\n", name, err) //nolint:errcheck // best-effort diagnostic
	}
	return p.afterLaunch(ctx, name, cfg, b)
}

// Stop closes the agent's block and drops its binding and metadata. Stop on an
// unknown name is a no-op. When Rex is unreachable the binding is kept and the
// error returned, so a later Stop can still close the block.
func (p *Provider) Stop(name string) error {
	defer p.invalidateCleanup()()
	lock := p.nameLock(name)
	lock.Lock()
	defer lock.Unlock()
	ctx := context.Background()
	b, ok, err := p.loadBinding(name)
	if err != nil {
		return err
	}
	if ok {
		if err := p.api.closeBlock(ctx, b.SessionID, b.BlockID); err != nil && !isNotFound(err) {
			return fmt.Errorf("rex: stop %q: %w", name, err)
		}
	}
	_ = p.removeBinding(name)
	_ = p.clearMeta(name)
	p.act.forget(name)
	return nil
}

// Interrupt sends Ctrl-C to the agent's block.
func (p *Provider) Interrupt(name string) error {
	defer p.invalidateCleanup()()
	ctx := context.Background()
	b, ok, err := p.loadBinding(name)
	if err != nil || !ok {
		return nil
	}
	if err := p.api.key(ctx, b.SessionID, b.BlockID, ctrlCKey); err != nil && !isNotFound(err) {
		return err
	}
	return nil
}

// IsRunning reports whether the agent's block exists and the program launched
// in it is still running. A block kept open after its program exited is not
// running, so the reconciler restarts it.
func (p *Provider) IsRunning(name string) bool {
	st, err := p.observe(context.Background(), name)
	return err == nil && st.running
}

// IsDeadRuntimeSession reports whether the session's block is still open but
// its program has exited (a corpse Stop should clean up).
func (p *Provider) IsDeadRuntimeSession(name string) (bool, error) {
	st, err := p.observe(context.Background(), name)
	if err != nil {
		return false, err
	}
	return st.exists && !st.running, nil
}

// IsAttached reports whether a Rex client currently owns the block's size —
// what Rex shows when someone has the tab open. Rex does not always assign an
// owner to a tab that is merely open in the app, so this can miss a viewer;
// Capabilities therefore does not claim reliable attachment reporting.
func (p *Provider) IsAttached(name string) bool {
	b, ok, err := p.loadBinding(name)
	if err != nil || !ok {
		return false
	}
	sz, err := p.api.size(context.Background(), b.SessionID, b.BlockID)
	return err == nil && sz.Owner != nil && *sz.Owner != ""
}

// Attach brings the agent's tab to the front in the Rex app. Rex has no
// terminal attach — the app is the terminal — so this returns immediately.
func (p *Provider) Attach(name string) error {
	b, ok, err := p.loadBinding(name)
	if err != nil {
		return err
	}
	if !ok {
		return runtime.ErrSessionNotFound
	}
	if err := p.api.focusBlock(context.Background(), b.SessionID, b.BlockID); err != nil {
		if isNotFound(err) {
			return runtime.ErrSessionNotFound
		}
		return err
	}
	fmt.Fprintf(os.Stderr, "rex: %q is shown in the Rex app (session %q)\n", name, p.SessionLabel()) //nolint:errcheck // user-facing note
	return nil
}

// ProcessAlive reports whether the block's program runs one of processNames,
// looking at Rex's foreground/child process info first and then the host
// process tree under the block's child (Rex servers this provider talks to are
// local).
func (p *Provider) ProcessAlive(name string, processNames []string) bool {
	st, err := p.observe(context.Background(), name)
	if err != nil || !st.running {
		return false
	}
	if len(processNames) == 0 {
		return true
	}
	return processMatches(st.proc, processNames)
}

// ObserveLiveness folds IsRunning and ProcessAlive into one Rex read, and also
// counts a live OSC 7501 report from the block's foreground program as alive:
// Claude Code reports its status itself, which is sturdier than matching its
// process name (it runs as a version-numbered binary).
func (p *Provider) ObserveLiveness(name string, processNames []string) runtime.Liveness {
	ctx := context.Background()
	st, err := p.observe(ctx, name)
	if err != nil || !st.running {
		return runtime.Liveness{}
	}
	if len(processNames) == 0 || processMatches(st.proc, processNames) {
		return runtime.Liveness{Running: true, Alive: true}
	}
	if ps, err := p.api.programStatus(ctx, st.b.SessionID, st.b.BlockID); err == nil {
		if root, ok := rootRecord(ps); ok && ownerIsForeground(root, st.proc) {
			return runtime.Liveness{Running: true, Alive: true}
		}
	}
	return runtime.Liveness{Running: true, Alive: false}
}

// Nudge pastes text into the agent's input and submits it. It refuses (with
// runtime.ErrPendingInteraction) while the program reports itself blocked on
// the user — typing into a permission prompt can pick one of its options.
func (p *Provider) Nudge(name string, content []runtime.ContentBlock) error {
	defer p.invalidateCleanup()()
	ctx := context.Background()
	st, err := p.observe(ctx, name)
	if err != nil {
		return err
	}
	if !st.exists {
		return runtime.ErrSessionNotFound
	}
	text := runtime.FlattenText(content)
	if text == "" {
		return nil
	}
	if ps, err := p.api.programStatus(ctx, st.b.SessionID, st.b.BlockID); err == nil {
		if root, ok := rootRecord(ps); ok && root.State == "blocked" && ownerIsForeground(root, st.proc) {
			return fmt.Errorf("rex: nudge %q: %w (program reports blocked/%s: %s); answer it with respond first", name, runtime.ErrPendingInteraction, root.Kind, root.Msg)
		}
	}
	if screen, err := p.api.screenText(ctx, st.b.SessionID, st.b.BlockID); err == nil && parseSelector(screen) != nil {
		return fmt.Errorf("rex: nudge %q: %w: a selector is on screen; answer it with respond first", name, runtime.ErrPendingInteraction)
	}
	if err := p.api.paste(ctx, st.b.SessionID, st.b.BlockID, text); err != nil {
		return mapGone(err)
	}
	// Give the program a moment to take the paste before the Enter, so a TUI
	// does not read the Enter as part of the pasted text.
	time.Sleep(nudgeSubmitDelay)
	return mapGone(p.api.key(ctx, st.b.SessionID, st.b.BlockID, enterKey))
}

// nudgeSubmitDelay separates the paste from its submitting Enter.
var nudgeSubmitDelay = 300 * time.Millisecond

// NudgeNow is Nudge: Nudge does not wait for idle on its own.
func (p *Provider) NudgeNow(name string, content []runtime.ContentBlock) error {
	return p.Nudge(name, content)
}

func mapGone(err error) error {
	if isNotFound(err) {
		return runtime.ErrSessionNotFound
	}
	return err
}

// Peek returns the last lines of the block's screen and scrollback.
func (p *Provider) Peek(name string, lines int) (string, error) {
	b, ok, err := p.loadBinding(name)
	if err != nil {
		return "", err
	}
	if !ok {
		return "", runtime.ErrSessionNotFound
	}
	text, err := p.api.screenText(context.Background(), b.SessionID, b.BlockID)
	if err != nil {
		return "", mapGone(err)
	}
	return tailLines(text, lines), nil
}

// tailLines returns the last n lines of text (all when n <= 0), ignoring
// trailing blank lines.
func tailLines(text string, n int) string {
	text = strings.TrimRight(text, "\n")
	if n <= 0 || text == "" {
		return text
	}
	parts := strings.Split(text, "\n")
	if len(parts) > n {
		parts = parts[len(parts)-n:]
	}
	return strings.Join(parts, "\n")
}

// ListRunning lists bound sessions whose program is running. Only sessions
// this provider launched are ever listed. When Rex is unreachable the
// observation fails with runtime.ErrRuntimeUnavailable rather than claiming no
// sessions exist.
func (p *Provider) ListRunning(prefix string) ([]string, error) {
	return p.listRunning(prefix, nil)
}

// Invalidate both observations predating a mutation and those made during it.
func (p *Provider) invalidateCleanup() func() {
	p.mutation.Add(1)
	return func() { p.mutation.Add(1) }
}

// ListRunningForDeadCheck provides a one-pass negative filter for corpse
// cleanup. Only positive running observations are reused. They can veto a
// stop, never authorize one. All other callers still observe Rex directly.
func (p *Provider) ListRunningForDeadCheck() ([]string, runtime.DeadRuntimeSessionChecker, error) {
	check := &cleanupCheck{p: p, generation: p.mutation.Load(), live: make(map[string]binding)}
	names, err := p.listRunning("", check.live)
	if err != nil {
		return nil, p, err
	}
	return names, check, nil
}

type cleanupCheck struct {
	mu         sync.Mutex
	p          *Provider
	generation uint64
	live       map[string]binding
}

// IsDeadRuntimeSession consumes a running observation at most once. A new
// binding (including a different child PID) needs its own process probe.
func (c *cleanupCheck) IsDeadRuntimeSession(name string) (bool, error) {
	c.mu.Lock()
	prior, found := c.live[name]
	delete(c.live, name)
	c.mu.Unlock()
	if found {
		b, ok, err := c.p.loadBinding(name)
		if err != nil {
			return false, err
		}
		if ok && b == prior && c.generation == c.p.mutation.Load() {
			return false, nil
		}
	}
	return c.p.IsDeadRuntimeSession(name)
}

func (p *Provider) listRunning(prefix string, live map[string]binding) ([]string, error) {
	bindings, err := p.allBindings()
	if err != nil {
		return nil, err
	}
	ctx := context.Background()
	out := []string{}
	for _, b := range bindings {
		if !strings.HasPrefix(b.Name, prefix) {
			continue
		}
		st, err := p.observe(ctx, b.Name)
		if err != nil {
			if isUnavailable(err) {
				return nil, fmt.Errorf("%w: %w", runtime.ErrRuntimeUnavailable, err)
			}
			return nil, err
		}
		if st.running {
			out = append(out, b.Name)
			if live != nil {
				live[b.Name] = st.b
			}
		}
	}
	return out, nil
}

// GetLastActivity reports when the block last showed signs of work: now while
// the program reports "working", else the later of its last OSC 7501 report
// and the last observed change of its screen. Zero means unknown.
func (p *Provider) GetLastActivity(name string) (time.Time, error) {
	b, ok, err := p.loadBinding(name)
	if err != nil || !ok {
		return time.Time{}, err
	}
	ctx := context.Background()
	var reported time.Time
	if ps, err := p.api.programStatus(ctx, b.SessionID, b.BlockID); err == nil {
		if root, ok := rootRecord(ps); ok {
			if root.State == "working" {
				return time.Now(), nil
			}
			if t, err := time.Parse(time.RFC3339Nano, root.UpdatedAt); err == nil {
				reported = t
			}
		}
	}
	changed := time.Time{}
	if text, err := p.api.screenText(ctx, b.SessionID, b.BlockID); err == nil {
		changed = p.act.observe(name, text, time.Now())
	}
	if reported.After(changed) {
		return reported, nil
	}
	return changed, nil
}

// ClearScrollback clears the block's screen and scrollback (Rex leaves a
// full-screen program's screen alone).
func (p *Provider) ClearScrollback(name string) error {
	defer p.invalidateCleanup()()
	b, ok, err := p.loadBinding(name)
	if err != nil || !ok {
		return nil
	}
	if err := p.api.clear(context.Background(), b.SessionID, b.BlockID); err != nil && !isNotFound(err) {
		return err
	}
	return nil
}

// CopyTo copies src into the session's working directory (best-effort).
func (p *Provider) CopyTo(name, src, relDst string) error {
	if _, err := os.Stat(src); err != nil {
		return nil
	}
	b, ok, err := p.loadBinding(name)
	if err != nil || !ok || b.WorkDir == "" {
		return nil
	}
	if relDst == "" {
		relDst = filepath.Base(src)
	}
	return runtime.StagePath(src, filepath.Join(b.WorkDir, relDst))
}

// SendKeys sends tmux-style key names to the block: named keys and chords as
// key events, anything else as typed text.
func (p *Provider) SendKeys(name string, keys ...string) error {
	defer p.invalidateCleanup()()
	b, ok, err := p.loadBinding(name)
	if err != nil || !ok {
		return nil
	}
	ctx := context.Background()
	for _, k := range keys {
		tk := translateKey(k)
		switch {
		case tk.payload != nil:
			err = p.api.key(ctx, b.SessionID, b.BlockID, *tk.payload)
		case tk.text != "":
			err = p.api.write(ctx, b.SessionID, b.BlockID, tk.text)
		default:
			continue
		}
		if isNotFound(err) {
			return nil
		}
		if err != nil {
			return err
		}
	}
	return nil
}

// RunLive is a no-op: session_live commands are tmux cosmetics (themes,
// bindings, status bars) with no Rex counterpart.
func (p *Provider) RunLive(_ string, _ runtime.Config) error { return nil }

// Capabilities reports what this provider can observe.
func (p *Provider) Capabilities() runtime.ProviderCapabilities {
	return runtime.ProviderCapabilities{
		// Rex does not reliably report whether a person is looking at a tab
		// (see IsAttached), so interactive sessions get timed-only sleep.
		CanReportAttachment: false,
		CanReportActivity:   true,
		CanStream:           false,
		CanAttachTTY:        false,
		// The startup nudge is a paste that a slow TUI can swallow; keep the
		// stalled-claim backstop on, as for herdr.
		NeedsClaimBackstop: true,
	}
}

// ── host-side setup commands ─────────────────────────────────────────────────

func hasSessionSetup(cfg runtime.Config) bool {
	return len(cfg.SessionSetup) > 0 || cfg.SessionSetupScript != ""
}

func (p *Provider) runPreStart(ctx context.Context, cfg runtime.Config) error {
	for i, cmd := range cfg.PreStart {
		if err := p.runSetupCommand(ctx, cmd, cfg.Env); err != nil {
			return fmt.Errorf("pre_start[%d]: %w", i, err)
		}
	}
	return nil
}

func (p *Provider) runSessionSetup(ctx context.Context, name string, cfg runtime.Config, stderr io.Writer) {
	if !hasSessionSetup(cfg) {
		return
	}
	env := make(map[string]string, len(cfg.Env)+1)
	for k, v := range cfg.Env {
		env[k] = v
	}
	env["PC_SESSION"] = name
	for i, cmd := range cfg.SessionSetup {
		if err := p.runSetupCommand(ctx, cmd, env); err != nil {
			fmt.Fprintf(stderr, "pc: session_setup[%d] warning: %v\n", i, err) //nolint:errcheck // best-effort warning
		}
	}
	if cfg.SessionSetupScript != "" {
		if err := p.runSetupCommand(ctx, cfg.SessionSetupScript, env); err != nil {
			fmt.Fprintf(stderr, "pc: session_setup_script warning: %v\n", err) //nolint:errcheck // best-effort warning
		}
	}
}

const (
	setupOutputLimit = 4096
	setupWaitDelay   = 2 * time.Second
	setupCancelGrace = 10 * time.Second
)

// runSetupCommand runs one lifecycle command host-side (`sh -c`), with the same
// budget shape as the tmux and herdr providers: a fixed deadline, or with
// setup_max_timeout an idle budget plus a ceiling; cooperative SIGTERM to the
// process group first; and a redacted output tail on failure.
func (p *Provider) runSetupCommand(ctx context.Context, cmd string, env map[string]string) error {
	idle, grace := time.Duration(0), setupWaitDelay
	if p.setupMaxTimeout > 0 {
		idle, grace = p.setupTimeout, setupCancelGrace
	}
	mon := execgrace.NewMonitor(ctx, idle, p.setupMaxTimeout)
	defer mon.Stop()
	runCtx := mon.Context()
	if !mon.Enabled() {
		var cancel context.CancelFunc
		runCtx, cancel = context.WithTimeout(ctx, p.setupTimeout)
		defer cancel()
	}
	c := exec.CommandContext(runCtx, "sh", "-c", cmd)
	if wd := strings.TrimSpace(env["PC_DIR"]); wd != "" {
		if _, err := os.Stat(wd); err == nil {
			c.Dir = wd
		} else if p.cityRoot != "" {
			c.Dir = p.cityRoot
		}
	}
	c.Env = os.Environ()
	for k, v := range env {
		c.Env = append(c.Env, k+"="+v)
	}
	var out bytes.Buffer
	w := mon.Writer(&out)
	c.Stdout, c.Stderr = w, w
	execgrace.Apply(c, grace)
	if err := c.Run(); err != nil {
		if errors.Is(err, exec.ErrWaitDelay) {
			return nil
		}
		if cause := context.Cause(runCtx); cause != nil && runCtx.Err() != nil {
			err = fmt.Errorf("%w: %w", cause, err)
		}
		tail, _ := runtime.RedactSecretsTail(out.String(), setupOutputLimit, runtime.SetupCommandSecrets(env))
		if tail = strings.TrimSpace(tail); tail != "" {
			return fmt.Errorf("%w: %s", err, tail)
		}
		return err
	}
	return nil
}

// effectiveWorkDir resolves the launch directory. A configured WorkDir must
// exist after staging and pre_start (Rex would silently fall back to $HOME).
func effectiveWorkDir(cfg runtime.Config, cityRoot string) (string, error) {
	if cfg.WorkDir != "" {
		info, err := os.Stat(cfg.WorkDir)
		if err != nil {
			return "", fmt.Errorf("workdir %q unavailable after staging/pre_start: %w", cfg.WorkDir, err)
		}
		if !info.IsDir() {
			return "", fmt.Errorf("workdir %q is not a directory", cfg.WorkDir)
		}
		return cfg.WorkDir, nil
	}
	if root := cfg.Env["PC_CITY_ROOT"]; root != "" {
		return root, nil
	}
	return cityRoot, nil
}
