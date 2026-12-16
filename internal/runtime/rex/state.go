package rex

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/honki12345/plasma-city/internal/runtime"
)

// On-disk state lives under the provider's state directory (the city's
// providerStateDir("rex", …)), never inside Rex:
//
//	rex-session.json          the Rex session this city created (ID + label)
//	bindings/<name>.json      plasma session name → Rex block it runs in
//	meta/<name>/<key>         SetMeta sidecar (Rex has no per-block KV)
//	launch/pc-rex-launch-*    private, short-lived launch files
//
// Every file is owner-only under owner-only directories: the meta sidecar holds
// the incarnation fence token, and launch files can hold credentials.

const (
	sessionRecordFile = "rex-session.json"
	bindingsDir       = "bindings"
	metaDirName       = "meta"
)

// sessionRecord is the Rex session this city owns. The provider only ever
// addresses the session by this recorded ID; it never adopts a session by its
// label, because Rex labels are not unique and the human's own sessions must
// stay untouched.
type sessionRecord struct {
	SessionID string `json:"session_id"`
	Label     string `json:"label"`
}

// binding ties one plasma session name to the Rex block running it.
type binding struct {
	Name      string `json:"name"`
	SessionID string `json:"session_id"`
	WindowID  string `json:"window_id,omitempty"`
	BlockID   string `json:"block_id"`
	WorkDir   string `json:"work_dir,omitempty"`
	// ChildPID is the block's program PID right after launch. A block whose
	// child PID later differs is not the incarnation we launched.
	ChildPID  int       `json:"child_pid,omitempty"`
	CreatedAt time.Time `json:"created_at"`
}

// pathSegment makes s safe as one path segment, reversibly enough that two
// distinct names never share a file ("a/b" and "a_b" stay apart).
func pathSegment(s string) string {
	esc := url.PathEscape(s)
	if esc == "" || esc == "." || esc == ".." {
		esc = strings.ReplaceAll(esc, ".", "%2E")
		if esc == "" {
			esc = "%00"
		}
	}
	return esc
}

func (p *Provider) ensureStateDir(parts ...string) (string, error) {
	if err := runtime.EnsurePrivateDir(p.stateDir); err != nil {
		return "", err
	}
	dir := p.stateDir
	for _, part := range parts {
		dir = filepath.Join(dir, part)
		if err := runtime.EnsurePrivateDir(dir); err != nil {
			return "", err
		}
	}
	return dir, nil
}

func writeJSON(path string, v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return runtime.WritePrivateFile(path, b)
}

func readJSON(path string, v any) (bool, error) {
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if err := json.Unmarshal(b, v); err != nil {
		return false, fmt.Errorf("decode %s: %w", path, err)
	}
	return true, nil
}

// ── session record ───────────────────────────────────────────────────────────

func (p *Provider) loadSessionRecord() (sessionRecord, bool, error) {
	var rec sessionRecord
	ok, err := readJSON(filepath.Join(p.stateDir, sessionRecordFile), &rec)
	if ok && rec.SessionID == "" {
		ok = false
	}
	return rec, ok, err
}

func (p *Provider) saveSessionRecord(rec sessionRecord) error {
	dir, err := p.ensureStateDir()
	if err != nil {
		return err
	}
	return writeJSON(filepath.Join(dir, sessionRecordFile), rec)
}

func (p *Provider) clearSessionRecord() error {
	err := os.Remove(filepath.Join(p.stateDir, sessionRecordFile))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}

// ── bindings ─────────────────────────────────────────────────────────────────

func (p *Provider) bindingPath(name string) string {
	return filepath.Join(p.stateDir, bindingsDir, pathSegment(name)+".json")
}

func (p *Provider) loadBinding(name string) (binding, bool, error) {
	var b binding
	ok, err := readJSON(p.bindingPath(name), &b)
	if ok && (b.BlockID == "" || b.SessionID == "") {
		ok = false
	}
	return b, ok, err
}

func (p *Provider) saveBinding(b binding) error {
	if _, err := p.ensureStateDir(bindingsDir); err != nil {
		return err
	}
	return writeJSON(p.bindingPath(b.Name), b)
}

func (p *Provider) removeBinding(name string) error {
	err := os.Remove(p.bindingPath(name))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}

// allBindings returns every recorded binding, sorted by name.
func (p *Provider) allBindings() ([]binding, error) {
	entries, err := os.ReadDir(filepath.Join(p.stateDir, bindingsDir))
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var out []binding
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		var b binding
		ok, err := readJSON(filepath.Join(p.stateDir, bindingsDir, e.Name()), &b)
		if err != nil || !ok || b.Name == "" || b.BlockID == "" {
			continue
		}
		out = append(out, b)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out, nil
}

// ── metadata sidecar ─────────────────────────────────────────────────────────

func (p *Provider) metaPath(name, key string) string {
	return filepath.Join(p.stateDir, metaDirName, pathSegment(name), pathSegment(key))
}

// SetMeta stores a per-session value in the private sidecar (Rex has no
// per-block key/value store). An empty value is stored, not deleted.
func (p *Provider) SetMeta(name, key, value string) error {
	if _, err := p.ensureStateDir(metaDirName, pathSegment(name)); err != nil {
		return err
	}
	return runtime.WritePrivateFile(p.metaPath(name, key), []byte(value))
}

// GetMeta reads a sidecar value; an unset key reads as "".
func (p *Provider) GetMeta(name, key string) (string, error) {
	b, err := os.ReadFile(p.metaPath(name, key))
	if errors.Is(err, os.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	return string(b), nil
}

// RemoveMeta deletes a sidecar value. Idempotent.
func (p *Provider) RemoveMeta(name, key string) error {
	err := os.Remove(p.metaPath(name, key))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}

func (p *Provider) clearMeta(name string) error {
	return os.RemoveAll(filepath.Join(p.stateDir, metaDirName, pathSegment(name)))
}

// seedMetaFromEnv mirrors tmux, whose GetMeta store is the session
// environment: identity keys (PC_SESSION_ID, PC_INSTANCE_TOKEN, …) must read
// back from the moment the runtime exists. Only the classified, non-credential
// half of the environment is persisted.
func (p *Provider) seedMetaFromEnv(name string, env map[string]string) error {
	seed, _ := runtime.SplitEnvForMetaSeed(env)
	for k, v := range seed {
		if err := p.SetMeta(name, k, v); err != nil {
			return fmt.Errorf("meta %q: %w", k, err)
		}
	}
	return nil
}
