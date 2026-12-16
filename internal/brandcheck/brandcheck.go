// Package brandcheck finds the upstream product name in text that people
// read: CLI help, dashboard pages, prompts written by `pc init`.
//
// tools/rebrand/rebrand.py rewrites "Gas City" to "Plasma City" in source,
// but it is case sensitive and does not touch built bundles, so lowercase
// spellings ("gas city") slipped through to the dashboard header. Tests call
// [Find] on user-visible text so a new leftover fails fast.
//
// The allow list mirrors the KEEP rules in tools/rebrand/rebrand.py: data
// names shared with bd and existing cities, upstream hosts and packs, the MIT
// attribution, and the "gastown" example pack name all stay as they are.
package brandcheck

import (
	"regexp"
	"strings"
)

// oldName matches spellings of the upstream product (Gas City / Gas Town)
// and the upstream CLI abbreviation used as a product name ("GC-managed").
var oldName = regexp.MustCompile(`(?i)\bgas[ _-]?city\b|\bgascity\w*|\bgas[ _-]town\b|\bGC-(?:managed|owned)\b|` + "`/gc-")

// allowed lists text that may contain an old-name match on purpose.
// Each entry is matched against the text around the hit.
var allowed = []*regexp.Regexp{
	// upstream pack registry and hosts (see docs/plasma/upstream-endpoints.md)
	regexp.MustCompile(`(?i)gascity-packs|gascitypacks|gascity\.com|gascityhall\.com`),
	// MIT attribution and "started from Gas City <version>" provenance
	regexp.MustCompile(`Gas City, Inc|Gas City Contributors|Gas City \d+\.\d+`),
	regexp.MustCompile(`(?i)upstream Gas City|Coming from Gas Town|Gas Town → Plasma City|from Gas Town`),
	// build tag and upstream release archive names
	regexp.MustCompile(`gascity_native_beads|gascity_<|gascity_\$|gascity_\d`),
}

// Hit is one leftover old name.
type Hit struct {
	Match   string
	Context string
}

// Find returns the old-name matches in text that no allow rule covers.
func Find(text string) []Hit {
	var hits []Hit
	for _, loc := range oldName.FindAllStringIndex(text, -1) {
		start, end := loc[0]-40, loc[1]+40
		if start < 0 {
			start = 0
		}
		if end > len(text) {
			end = len(text)
		}
		ctx := text[start:end]
		if isAllowed(ctx) {
			continue
		}
		hits = append(hits, Hit{Match: text[loc[0]:loc[1]], Context: strings.TrimSpace(ctx)})
	}
	return hits
}

func isAllowed(ctx string) bool {
	for _, re := range allowed {
		if re.MatchString(ctx) {
			return true
		}
	}
	return false
}
