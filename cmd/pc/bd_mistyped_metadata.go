package main

import (
	"github.com/honki12345/plasma-city/internal/bdflags"
)

// mistypedMetadataPairRefusal reports whether a `pc bd` invocation carries
// `--set-metadata` pairs bd would silently drop, and the message to print.
//
// pc bd writes exec raw bd, so nothing upstream of this sees them. It depends
// only on internal/bdflags — the upstream-owned source of truth for bd's flag
// names — so this guard carries no fork-local dependency.
func mistypedMetadataPairRefusal(bdArgs []string) (string, bool) {
	verb, verbArgs := bdflags.SplitGlobalFlags(bdArgs)
	return bdflags.DroppedMetadataRefusal("pc bd", verb, verbArgs)
}
