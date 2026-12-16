package acceptancehelpers

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

// The live acceptance tiers (tier_c, tutorial_goldens, worker_inference)
// run their agents on Rex, Plasma City's only terminal runtime. Rex is a
// desktop/server app the test never starts or stops (REX_AUTOSTART=0): a
// machine without a reachable Rex server skips these tiers ("Rex not
// available") instead of failing.
//
// Everything below addresses Rex sessions by the ID the city's provider
// recorded in its own state dir, never by label: the human's own Rex
// sessions are never listed by ID, read, typed into or closed.

const (
	// RexDefaultBin is where the Rex app ships its CLI on macOS.
	RexDefaultBin = "/Applications/Rex.app/Contents/Helpers/Rex Server.rex/Contents/MacOS/rex"
	// RexBinEnv / RexServerEnv mirror internal/runtime/rex.
	RexBinEnv    = "PC_REX_BIN"
	RexServerEnv = "PC_REX_SERVER"
	// RexSessionPrefixEnv sets the Rex session label prefix of every city
	// a test starts; RexTestLabelPrefix marks test cities "PC test <city>".
	RexSessionPrefixEnv = "PC_REX_SESSION_PREFIX"
	RexTestLabelPrefix  = "PC test"
)

// RexBin returns the rex CLI path the provider will use.
func RexBin() string {
	if v := strings.TrimSpace(os.Getenv(RexBinEnv)); v != "" {
		return v
	}
	return RexDefaultBin
}

// rexCLI runs one rex CLI command with autostart off, in an environment
// that lets it find the user's running server (HOME) and nothing else.
func rexCLI(ctx context.Context, stdin []byte, args ...string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, RexBin(), append([]string{"--autostart=false"}, args...)...)
	env := []string{"REX_AUTOSTART=0", "PATH=/usr/bin:/bin:/usr/sbin:/sbin"}
	for _, k := range []string{"HOME", "USER", "LOGNAME", "TMPDIR"} {
		if v := os.Getenv(k); v != "" {
			env = append(env, k+"="+v)
		}
	}
	if v := strings.TrimSpace(os.Getenv(RexServerEnv)); v != "" {
		env = append(env, "REX_SERVER="+v)
	}
	cmd.Env = env
	if stdin != nil {
		cmd.Stdin = bytes.NewReader(stdin)
	}
	var stdout, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(stderr.String())
		if len(msg) > 200 {
			msg = msg[:200]
		}
		return nil, fmt.Errorf("rex %s: %w (%s)", args[0], err, msg)
	}
	return stdout.Bytes(), nil
}

type rexSession struct {
	SessionID string `json:"session_id"`
	Label     string `json:"label"`
}

func rexListSessions(ctx context.Context) ([]rexSession, error) {
	out, err := rexCLI(ctx, []byte("{}"), "api", "call", "session.list", "-")
	if err != nil {
		return nil, err
	}
	var reply struct {
		Sessions []rexSession `json:"sessions"`
	}
	if err := json.Unmarshal(out, &reply); err != nil {
		return nil, fmt.Errorf("rex session.list: %w", err)
	}
	return reply.Sessions, nil
}

// RexUnavailableReason returns "" when a Rex server answers, else why not
// ("Rex not available: …"). It never starts a server.
func RexUnavailableReason() string {
	if _, err := os.Stat(RexBin()); err != nil {
		return fmt.Sprintf("Rex not available: rex CLI not found at %q (set %s)", RexBin(), RexBinEnv)
	}
	if _, err := rexListSessions(context.Background()); err != nil {
		return "Rex not available: no Rex server answered (plasma city never starts one): " + err.Error()
	}
	return ""
}

// WithRexTestRuntime points env at the real Rex runtime for a live tier:
// PC_SESSION is cleared so cities use their default runtime (Rex), test
// cities are labeled "PC test <city>", the supervisor never installs a
// platform service (no LaunchAgents plist / systemd unit), and the
// operator's Rex CLI/server overrides are carried over.
func WithRexTestRuntime(env *Env) *Env {
	env.Without("PC_SESSION").
		With(RexSessionPrefixEnv, RexTestLabelPrefix).
		With("PC_SUPERVISOR_SERVICE", "none")
	for _, k := range []string{RexBinEnv, RexServerEnv} {
		if v := strings.TrimSpace(os.Getenv(k)); v != "" {
			env.With(k, v)
		}
	}
	return env
}

// RexCityStateDirs returns the candidate Rex provider state dirs pc uses for
// cityDir under env (mirrors cmd/pc providerStateDir: the supervisor runtime
// dir, which is PC_HOME for an isolated home, else $XDG_RUNTIME_DIR/pc, plus
// rex/<sha256(cityPath)[:4]>). Both the given and the symlink-resolved city
// path are returned, since pc identifies a city by its resolved path.
func RexCityStateDirs(env *Env, cityDir string) []string {
	roots := []string{}
	if h := strings.TrimSpace(env.Get("PC_HOME")); h != "" {
		roots = append(roots, h)
		if r, err := filepath.EvalSymlinks(h); err == nil && r != h {
			roots = append(roots, r)
		}
	}
	if x := strings.TrimSpace(env.Get("XDG_RUNTIME_DIR")); x != "" {
		roots = append(roots, filepath.Join(x, "pc"))
	}
	paths := []string{filepath.Clean(cityDir)}
	if r, err := filepath.EvalSymlinks(cityDir); err == nil {
		paths = append(paths, filepath.Clean(r))
	}
	for _, p := range append([]string(nil), paths...) {
		switch {
		case strings.HasPrefix(p, "/private/"):
			paths = append(paths, strings.TrimPrefix(p, "/private"))
		case strings.HasPrefix(p, "/tmp/") || strings.HasPrefix(p, "/var/"):
			paths = append(paths, "/private"+p)
		}
	}
	seen := map[string]bool{}
	var out []string
	for _, root := range roots {
		for _, p := range paths {
			sum := sha256.Sum256([]byte(p))
			d := filepath.Join(root, "rex", hex.EncodeToString(sum[:4]))
			if !seen[d] {
				seen[d] = true
				out = append(out, d)
			}
		}
	}
	return out
}

// rexRecordedSessionID reads the session ID a city's Rex provider recorded.
func rexRecordedSessionID(stateDir string) (id, label string, ok bool) {
	data, err := os.ReadFile(filepath.Join(stateDir, "rex-session.json"))
	if err != nil {
		return "", "", false
	}
	var rec struct {
		SessionID string `json:"session_id"`
		Label     string `json:"label"`
	}
	if json.Unmarshal(data, &rec) != nil || !strings.HasPrefix(rec.SessionID, "session:") {
		return "", "", false
	}
	return rec.SessionID, rec.Label, true
}

// RexRecordedSessions returns the Rex sessions (ID → label) the city's
// provider recorded under env. Nothing is read from Rex.
func RexRecordedSessions(env *Env, cityDir string) map[string]string {
	out := map[string]string{}
	for _, dir := range RexCityStateDirs(env, cityDir) {
		if id, label, ok := rexRecordedSessionID(dir); ok {
			out[id] = label
		}
	}
	return out
}

// CloseRexCitySessions closes the Rex session(s) the city's provider
// recorded, by ID, and reports which it closed. Call it after `pc stop` so
// a failed or interrupted test never leaves its tabs behind. It refuses
// any session whose label does not start with the test prefix.
func CloseRexCitySessions(env *Env, cityDir string) ([]string, error) {
	recorded := RexRecordedSessions(env, cityDir)
	if len(recorded) == 0 {
		return nil, nil
	}
	ctx := context.Background()
	open, err := rexListSessions(ctx)
	if err != nil {
		return nil, err
	}
	var closed []string
	var errs []string
	for _, s := range open {
		label, ours := recorded[s.SessionID]
		if !ours {
			continue
		}
		if !strings.HasPrefix(s.Label, RexTestLabelPrefix+" ") {
			errs = append(errs, fmt.Sprintf("refusing to close %s: label %q is not a test label", s.SessionID, s.Label))
			continue
		}
		if _, err := rexCLI(ctx, nil, "kill", s.SessionID); err != nil {
			errs = append(errs, err.Error())
			continue
		}
		closed = append(closed, label)
	}
	if len(errs) > 0 {
		return closed, fmt.Errorf("%s", strings.Join(errs, "; "))
	}
	return closed, nil
}

// RexTestSessionLabels lists the labels (only) of open Rex sessions whose
// label starts with "PC test ", for after-run checks.
func RexTestSessionLabels() ([]string, error) {
	open, err := rexListSessions(context.Background())
	if err != nil {
		return nil, err
	}
	var out []string
	for _, s := range open {
		if strings.HasPrefix(s.Label, RexTestLabelPrefix+" ") {
			out = append(out, s.Label)
		}
	}
	return out, nil
}

// registerRexCityCleanup closes the city's own Rex session when the test
// ends, pass or fail. NewCityAt registers it before any other cleanup of the
// city, so (cleanups run last-in first-out) it runs after `pc stop`,
// `pc unregister` and `pc supervisor stop` — nothing is left to reopen it.
func (c *City) registerRexCityCleanup() {
	c.t.Helper()
	c.t.Cleanup(func() {
		closed, err := CloseRexCitySessions(c.Env, c.Dir)
		if err != nil {
			c.t.Errorf("closing the test city's Rex session: %v", err)
		}
		for _, l := range closed {
			c.t.Logf("closed leftover test Rex session %q", l)
		}
	})
}

// UsesRex reports whether env runs cities on the real Rex runtime (set up
// by WithRexTestRuntime).
func UsesRex(env *Env) bool {
	return env != nil && env.Get("PC_SESSION") == "" && env.Get(RexSessionPrefixEnv) != ""
}
