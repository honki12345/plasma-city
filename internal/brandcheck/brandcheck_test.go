package brandcheck

import "testing"

func TestFindFlagsOldNames(t *testing.T) {
	for _, text := range []string{
		`<span>gas city</span>`,
		`<title>Gas City</title>`,
		`run the gascity supervisor`,
		`GIT_AUTHOR_NAME="Gas Town Daemon"`,
		`Set the city endpoint to GC-managed`,
		"those `/gc-*` entries",
	} {
		if len(Find(text)) == 0 {
			t.Errorf("Find(%q) found nothing; want an old-name hit", text)
		}
	}
}

func TestFindAllowsKeptNames(t *testing.T) {
	for _, text := range []string{
		`plasma city`,
		`pc rig add ./my-project --include gastown`,
		`registry gastownhall/gascity-packs`,
		`https://docs.gascity.com`,
		`Copyright (c) Gas City, Inc.`,
		`Plasma City started from Gas City 1.5.2`,
		`build pc with -tags gascity_native_beads`,
		`bead gc-123 and issue_prefix gc`,
		`dolt gc ran`,
		`Bead GC: purged 3 expired bead(s)`,
		`skills gc-work`,
	} {
		if hits := Find(text); len(hits) != 0 {
			t.Errorf("Find(%q) = %v; want no hits", text, hits)
		}
	}
}
