//go:build !gascity_native_beads

package main

import "github.com/honki12345/plasma-city/internal/beads"

func openOptimizedDoltliteStore(_ string, _ *beads.BdStore) (beads.Store, bool) {
	return nil, false
}
