package main

import (
	"github.com/honki12345/plasma-city/internal/beads"
	"github.com/honki12345/plasma-city/internal/sling"
)

func collectAttachedBeads(parent beads.Bead, store beads.Store, childQuerier BeadChildQuerier) ([]beads.Bead, error) {
	return sling.CollectAttachedBeads(parent, store, childQuerier)
}

func attachmentLabel(b beads.Bead) string {
	return sling.AttachmentLabel(b)
}
