package main

import (
	"bytes"
	"fmt"
	"os"
	"path/filepath"
)

// beadEventHookNames lists the pc-installed bd event-forwarding hook names
// removed by installBeadHooks. These hooks previously spawned a pc subprocess
// per bead write; the controller's CachingStore now emits the same events
// in-process and runs convoy/wisp/molecule autoclose natively.
var beadEventHookNames = []string{"on_create", "on_update", "on_close"}

// hookStampLine returns the version-stamp comment embedded in pc-managed hook
// scripts so that installBeadHooks can distinguish them from user-authored hooks.
func hookStampLine() string {
	return fmt.Sprintf("# pc-hook-stamp: %s %s", date, commit)
}

// upstreamCLIName and upstreamEnvPrefix are the upstream Gas City CLI's own
// spellings. Cities created by it carry them in on-disk hooks, so pc still
// recognises them. Built from runes so the rebrand tool leaves them alone.
var (
	upstreamCLIName   = string([]rune{'g', 'c'})
	upstreamEnvPrefix = string([]rune{'G', 'C'})
)

// isGCManagedHook reports whether the hook content was written by pc.
// It recognizes both the current pc-hook-stamp format and the legacy
// "# Installed by pc" marker used before stamping was introduced.
// Only pc-managed hooks are removed during cleanup; user-authored hooks
// with the same filename are left untouched.
func isGCManagedHook(content []byte) bool {
	if parseHookStampDate(content) != "" {
		return true
	}
	// Legacy hooks written before stamping use "# Installed by <cli>" as the
	// first marker line and invoke "$<CLI>_BIN" event emit per write. Hooks
	// installed by the upstream Gas City CLI carry the pc spellings; they are
	// on disk in existing cities and must still converge.
	for _, legacy := range []struct{ marker, emit string }{
		{"# Installed by pc", `"$PC_BIN" event emit`},
		{"# Installed by " + upstreamCLIName, `"$` + upstreamEnvPrefix + `_BIN" event emit`},
	} {
		if bytes.Contains(content, []byte(legacy.marker)) && bytes.Contains(content, []byte(legacy.emit)) {
			return true
		}
	}
	return false
}

// parseHookStampDate extracts the build date from a hook script's stamp line.
// Returns empty string if no stamp is found.
func parseHookStampDate(content []byte) string {
	for _, line := range bytes.Split(content, []byte("\n")) {
		line = bytes.TrimSpace(line)
		if bytes.HasPrefix(line, []byte("# pc-hook-stamp: ")) || bytes.HasPrefix(line, []byte("# pc"+"-hook-stamp: ")) {
			parts := bytes.Fields(line)
			if len(parts) >= 3 {
				return string(parts[2])
			}
		}
	}
	return ""
}

// installBeadHooks removes any pc-installed bead event-forwarding hooks from
// dir/.beads/hooks/. The hook subprocess chain (pc event emit + pc convoy
// autoclose + pc wisp autoclose + pc molecule autoclose) is replaced by the
// controller's in-process CachingStore event path, which emits the same events
// via its onChange callback and runs autoclose in runBeadCloseAutoclose.
//
// Only hooks that carry a pc-hook-stamp are removed; user-authored hooks with
// the same filename are left untouched. This function is idempotent: it is
// safe to call when the hooks do not exist.
func installBeadHooks(dir, _ string) error {
	hooksDir := filepath.Join(dir, ".beads", "hooks")
	for _, filename := range beadEventHookNames {
		hookPath := filepath.Join(hooksDir, filename)
		content, err := os.ReadFile(hookPath)
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return fmt.Errorf("reading bead event hook %s: %w", filename, err)
		}
		if !isGCManagedHook(content) {
			continue
		}
		if err := os.Remove(hookPath); err != nil && !os.IsNotExist(err) {
			return fmt.Errorf("removing bead event hook %s: %w", filename, err)
		}
	}
	return nil
}
