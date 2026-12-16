package processenv

import (
	"os"
	"path/filepath"
	"strings"
)

// PrependGCBinDirToPATH ensures that the directory containing the pc binary
// is the first entry in env["PATH"]. If env["PATH"] is unset, falls back to
// the calling process's PATH as the base.
//
// This protects spawned agents (which may write `pc` in shell prompts) from
// PATH collisions with unrelated binaries — notably Homebrew's `graphviz`
// package, which ships /opt/homebrew/bin/pc and breaks bare `pc` invocations
// for any agent whose PATH happens to put /opt/homebrew/bin first.
//
// gcBin is the absolute path to the pc binary (typically the value the caller
// also writes to env["PC_BIN"]). If empty or has no directory component, the
// function is a no-op.
//
// Both the CLI launch path (cmd/pc/template_resolve.go) and the API session-env
// builder (internal/api cityAnchoredSessionEnv) call this so the PC_BIN/PATH
// pair can never drift apart between the two session-launch surfaces.
func PrependGCBinDirToPATH(env map[string]string, gcBin string) {
	if gcBin == "" {
		return
	}
	dir := filepath.Dir(gcBin)
	if dir == "" || dir == "." {
		return
	}
	sep := string(os.PathListSeparator)
	base, ok := env["PATH"]
	if !ok {
		base = os.Getenv("PATH")
	}
	if base == "" {
		env["PATH"] = dir
		return
	}

	parts := strings.Split(base, sep)
	entries := []string{dir}
	for _, p := range parts {
		if p == dir {
			continue
		}
		entries = append(entries, p)
	}
	env["PATH"] = strings.Join(entries, sep)
}
