package runproj

import (
	"testing"

	"github.com/honki12345/plasma-city/internal/beads"
)

func TestRunLaneTitledAfterOriginRequestCard(t *testing.T) {
	root := runRoot("r1", "inbox-card")
	root.Title = "inbox-card"
	root.Status = "in_progress"
	step := beads.Bead{ID: "s1", Title: "구현", Type: "task", Status: "in_progress",
		Metadata: map[string]string{"pc.root_bead_id": "r1", "pc.step_id": "implement-work"}}
	origin := beads.Bead{ID: "o1", Title: "진행상황 보기 어려움", Type: "task", Status: "in_progress",
		Metadata: map[string]string{"inbox.workflow": "r1"}}
	list := []beads.Bead{root, step, origin}

	lane, ok := BuildRunLane(list, "r1")
	if !ok {
		t.Fatal("lane not built")
	}
	if lane.Title != "진행상황 보기 어려움" {
		t.Fatalf("BuildRunLane title = %q", lane.Title)
	}
	sum := BuildRunSummary(list)
	found := false
	for _, l := range append(append([]RunLane{}, sum.Lanes...), sum.BlockedLanes...) {
		if l.ID == "r1" {
			found = true
			if l.Title != "진행상황 보기 어려움" {
				t.Fatalf("summary title = %q", l.Title)
			}
		}
	}
	if !found {
		t.Fatal("lane r1 missing from summary")
	}

	// Without an origin card the root's own title stays.
	lane, _ = BuildRunLane([]beads.Bead{root, step}, "r1")
	if lane.Title != "inbox-card" {
		t.Fatalf("no-origin title = %q", lane.Title)
	}
}
