package rex

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/honki12345/plasma-city/internal/runtime"
	"github.com/honki12345/plasma-city/internal/shellquote"
)

// The agent is started from a private launch script instead of putting the
// command and environment on Rex's block options:
//
//   - Rex documents a terminal's env option as "saved with the terminal, not
//     for secrets" — it persists in the server's layout. Agent environments
//     carry API keys, so nothing from cfg.Env goes there.
//   - The startup prompt (cfg.PromptSuffix) can be large; keeping it in a file
//     keeps it out of every process argv until the agent's own exec.
//
// The script is 0600 inside a 0700 directory, deletes itself as its first
// action (the shell keeps reading from its open descriptor), and the provider
// deletes it too if the block never starts. Stale leftovers are swept.

const (
	launchDirName    = "launch"
	launchFilePrefix = "pc-rex-launch-"
	staleLaunchAge   = 10 * time.Minute
)

var envNameRe = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)

// envNotForwarded are variables Rex sets for the terminal itself; overriding
// them from the agent environment would lie to the program about its terminal.
var envNotForwarded = map[string]bool{"TERM": true, "TMUX": true, "TMUX_PANE": true}

// launchCommandLine renders the agent command the way the tmux provider does:
// the configured command, then the prompt flag and the already shell-quoted
// prompt suffix.
func launchCommandLine(cfg runtime.Config) string {
	cmd := strings.TrimSpace(cfg.Command)
	if cmd == "" || cfg.PromptSuffix == "" {
		return cmd
	}
	if cfg.PromptFlag != "" {
		return cmd + " " + cfg.PromptFlag + " " + cfg.PromptSuffix
	}
	return cmd + " " + cfg.PromptSuffix
}

// launchScript renders the launch script for cfg. path is the script's own
// location, removed first thing.
func launchScript(path string, cfg runtime.Config, name string) string {
	var b strings.Builder
	b.WriteString("#!/bin/sh\n")
	b.WriteString("rm -f -- " + shellquote.Quote(path) + "\n")
	keys := make([]string, 0, len(cfg.Env)+1)
	env := make(map[string]string, len(cfg.Env)+1)
	for k, v := range cfg.Env {
		env[k] = v
	}
	if _, ok := env["PC_SESSION"]; !ok && name != "" {
		env["PC_SESSION"] = name
	}
	for k := range env {
		if envNameRe.MatchString(k) && !envNotForwarded[k] {
			keys = append(keys, k)
		}
	}
	sort.Strings(keys)
	for _, k := range keys {
		b.WriteString("export " + k + "=" + shellquote.Quote(env[k]) + "\n")
	}
	if line := launchCommandLine(cfg); line != "" {
		// exec through sh -c so a simple command replaces the shell and the
		// block's program ends when the agent ends.
		b.WriteString("exec /bin/sh -c " + shellquote.Quote(line) + "\n")
	} else {
		// No command: the session is the user's own login shell.
		b.WriteString(`exec "${SHELL:-/bin/sh}" -l` + "\n")
	}
	return b.String()
}

// writeLaunchScript stages the launch script under the provider state dir and
// returns its path plus a cleanup func (safe to call after the script removed
// itself).
func (p *Provider) writeLaunchScript(name string, cfg runtime.Config) (string, func(), error) {
	dir, err := p.ensureStateDir(launchDirName)
	if err != nil {
		return "", nil, err
	}
	sweepStaleLaunchFiles(dir)
	f, err := os.CreateTemp(dir, launchFilePrefix+"*.sh")
	if err != nil {
		return "", nil, err
	}
	path := f.Name()
	cleanup := func() { _ = os.Remove(path) }
	if err := f.Chmod(0o600); err != nil {
		_ = f.Close()
		cleanup()
		return "", nil, err
	}
	if _, err := f.WriteString(launchScript(path, cfg, name)); err != nil {
		_ = f.Close()
		cleanup()
		return "", nil, err
	}
	if err := f.Close(); err != nil {
		cleanup()
		return "", nil, err
	}
	return path, cleanup, nil
}

// sweepStaleLaunchFiles removes launch scripts a crashed provider left behind.
// A live one exists only between staging and the block's first instruction.
func sweepStaleLaunchFiles(dir string) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	cutoff := time.Now().Add(-staleLaunchAge)
	for _, e := range entries {
		if e.IsDir() || !strings.HasPrefix(e.Name(), launchFilePrefix) {
			continue
		}
		if info, err := e.Info(); err == nil && info.ModTime().Before(cutoff) {
			_ = os.Remove(filepath.Join(dir, e.Name()))
		}
	}
}

// blockOptions builds the terminal options for a launch script. The script
// runs through the user's login shell environment (so PATH finds claude,
// codex, …), and the block stays open after the program exits so its exit
// status and last screen remain readable until Stop closes it.
func blockOptions(scriptPath, workDir string) terminalOptions {
	return terminalOptions{
		Command: []string{"/bin/sh", scriptPath},
		Cwd:     workDir,
		Exit:    map[string]any{"on_completion": false},
	}
}

// tabLabel is the Rex window/block label for a session: the themed alias when
// the reconciler supplied one, else the session name. Labels are cosmetic —
// the provider addresses blocks by ID only.
func tabLabel(name string, env map[string]string) string {
	label := name
	if alias := strings.TrimSpace(env["PC_ALIAS"]); alias != "" {
		label = alias
	}
	if len(label) > 120 {
		label = label[:120]
	}
	return label
}

// startupNudgeText is what Start types after launch: cfg.Nudge. The behavioral
// prime (cfg.PromptSuffix) rides the launch command, as under tmux.
func startupNudgeText(cfg runtime.Config) string { return cfg.Nudge }

func describeLaunch(cfg runtime.Config) string {
	if strings.TrimSpace(cfg.Command) == "" {
		return "login shell"
	}
	fields := strings.Fields(cfg.Command)
	return fmt.Sprintf("%s (+%d args)", filepath.Base(fields[0]), len(fields)-1)
}
