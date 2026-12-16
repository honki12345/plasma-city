package main

import (
	"strings"

	"github.com/honki12345/plasma-city/internal/config"
)

// rigOwnsBeadStore reports whether a rig has a bead store of its own inside
// its repository. Unbound rigs (no path) and beads="city" rigs do not: the
// latter register a repository for worktrees and agent work dirs only, and
// their beads live in the city store.
func rigOwnsBeadStore(rig config.Rig) bool {
	return strings.TrimSpace(rig.Path) != "" && !rig.UsesCityBeads()
}

// storeOwningRigs returns the rigs that own a bead store, preserving order.
// Callers that initialize, wait on, route to, or write into a rig's .beads
// directory iterate this instead of cfg.Rigs so a beads="city" repository is
// never touched.
func storeOwningRigs(rigs []config.Rig) []config.Rig {
	out := make([]config.Rig, 0, len(rigs))
	for _, rig := range rigs {
		if rig.UsesCityBeads() {
			continue
		}
		out = append(out, rig)
	}
	return out
}

// rigSharesCityBeads reports whether the named rig is configured with
// beads = "city".
func rigSharesCityBeads(cfg *config.City, rigName string) bool {
	if cfg == nil || rigName == "" {
		return false
	}
	for i := range cfg.Rigs {
		if cfg.Rigs[i].Name == rigName {
			return cfg.Rigs[i].UsesCityBeads()
		}
	}
	return false
}
