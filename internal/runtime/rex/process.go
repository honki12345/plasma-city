package rex

import (
	"path/filepath"
	"strings"

	"github.com/honki12345/plasma-city/internal/runtime/proctable"
)

// snapshotProcesses is the host process table, replaceable in tests.
var snapshotProcesses = proctable.SnapshotProcesses

// processMatches reports whether the block's program runs one of names: first
// in Rex's own foreground/child/ancestor records, then anywhere in the host
// process tree under the block's child (an agent behind a wrapper such as
// caffeinate is a descendant, not the foreground).
func processMatches(proc processReply, names []string) bool {
	cands := []*procInfo{proc.Foreground, proc.Child}
	for i := range proc.Ancestors {
		cands = append(cands, &proc.Ancestors[i])
	}
	for _, c := range cands {
		if c != nil && nameMatches(c, names) {
			return true
		}
	}
	if proc.Child == nil || proc.Child.PID <= 0 {
		return false
	}
	records, err := snapshotProcesses()
	if err != nil || len(records) == 0 {
		return false
	}
	roots := []int{proc.Child.PID}
	if proc.Foreground != nil && proc.Foreground.PID > 0 {
		roots = append(roots, proc.Foreground.PID)
	}
	return proctable.DescendantAlive(records, roots, names)
}

func nameMatches(c *procInfo, names []string) bool {
	for _, cand := range []string{c.Name, filepath.Base(c.Path)} {
		cand = strings.TrimPrefix(cand, "-")
		if cand == "" || cand == "." {
			continue
		}
		for _, want := range names {
			if cand == want {
				return true
			}
		}
	}
	return false
}
