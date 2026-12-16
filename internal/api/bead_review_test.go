package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/honki12345/plasma-city/internal/beads"
)

func reviewPost(t *testing.T, h http.Handler, state *fakeState, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest("POST", cityURL(state, path), strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-GC-Request", "test")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func newHumanGateFixture(t *testing.T) (*fakeState, beads.Store, beads.Bead, beads.Bead) {
	t.Helper()
	state := newFakeState(t)
	store := state.stores["myrig"]
	fix, err := store.Create(beads.Bead{Title: "고치기"})
	if err != nil {
		t.Fatalf("Create(fix): %v", err)
	}
	if err := store.Close(fix.ID); err != nil {
		t.Fatalf("Close(fix): %v", err)
	}
	gate, err := store.Create(beads.Bead{Title: "Gate: human dev-merge-approval", Type: "gate", AwaitType: "human"})
	if err != nil {
		t.Fatalf("Create(gate): %v", err)
	}
	return state, store, fix, gate
}

func TestBeadReviewApproveClosesHumanGate(t *testing.T) {
	state, store, _, gate := newHumanGateFixture(t)
	h := newTestCityHandler(t, state)

	rec := reviewPost(t, h, state, "/bead/"+gate.ID+"/review", `{"decision":"approve","author":"hoon"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("approve status = %d body=%s", rec.Code, rec.Body.String())
	}
	got, err := store.Get(gate.ID)
	if err != nil {
		t.Fatalf("Get: %v", err)
	}
	if got.Status != "closed" || got.Metadata[reviewStateKey] != reviewApproved {
		t.Fatalf("gate after approve = status %q review %q", got.Status, got.Metadata[reviewStateKey])
	}
	again := reviewPost(t, h, state, "/bead/"+gate.ID+"/review", `{"decision":"approve"}`)
	if again.Code != http.StatusConflict {
		t.Fatalf("second approve status = %d, want 409", again.Code)
	}
}

func TestBeadReviewRequestChangesReopensFixAndComments(t *testing.T) {
	state, store, fix, gate := newHumanGateFixture(t)
	h := newTestCityHandler(t, state)

	if rec := reviewPost(t, h, state, "/bead/"+gate.ID+"/review", `{"decision":"request_changes","fix_bead":"`+fix.ID+`"}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("missing reason status = %d, want 400", rec.Code)
	}
	rec := reviewPost(t, h, state, "/bead/"+gate.ID+"/review",
		`{"decision":"request_changes","reason":"버튼 문구가 다름","fix_bead":"`+fix.ID+`","author":"hoon"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("request_changes status = %d body=%s", rec.Code, rec.Body.String())
	}
	g, _ := store.Get(gate.ID)
	if g.Status == "closed" || g.Metadata[reviewStateKey] != reviewChangesRequested || g.Metadata[reviewFixKey] != fix.ID {
		t.Fatalf("gate = status %q meta %v, want open + changes_requested", g.Status, g.Metadata)
	}
	f, _ := store.Get(fix.ID)
	if f.Status == "closed" || f.Metadata[reviewReasonKey] != "버튼 문구가 다름" {
		t.Fatalf("fix = status %q meta %v, want reopened with reason", f.Status, f.Metadata)
	}

	for _, id := range []string{gate.ID, fix.ID} {
		getRec := httptest.NewRecorder()
		h.ServeHTTP(getRec, httptest.NewRequest("GET", cityURL(state, "/bead/"+id+"/comments"), nil))
		if getRec.Code != http.StatusOK {
			t.Fatalf("comments %s status = %d", id, getRec.Code)
		}
		var resp BeadCommentsResponse
		if err := json.NewDecoder(getRec.Body).Decode(&resp); err != nil {
			t.Fatalf("decode: %v", err)
		}
		if len(resp.Comments) != 1 || !strings.Contains(resp.Comments[0].Text, "버튼 문구가 다름") {
			t.Fatalf("comments on %s = %+v, want the reason", id, resp.Comments)
		}
	}
}

func TestBeadReviewRejectsNonGate(t *testing.T) {
	state := newFakeState(t)
	b, err := state.stores["myrig"].Create(beads.Bead{Title: "task"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	h := newTestCityHandler(t, state)
	if rec := reviewPost(t, h, state, "/bead/"+b.ID+"/review", `{"decision":"approve"}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("non-gate approve status = %d, want 400", rec.Code)
	}
}

func TestBeadCommentAddAndList(t *testing.T) {
	state := newFakeState(t)
	b, err := state.stores["myrig"].Create(beads.Bead{Title: "task"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	h := newTestCityHandler(t, state)
	if rec := reviewPost(t, h, state, "/bead/"+b.ID+"/comments", `{"text":"메모"}`); rec.Code != http.StatusOK {
		t.Fatalf("add comment status = %d body=%s", rec.Code, rec.Body.String())
	}
	got, err := state.stores["myrig"].(beads.Commenter).Comments(b.ID)
	if err != nil || len(got) != 1 || got[0].Text != "메모" {
		t.Fatalf("comments = %+v err=%v", got, err)
	}
}

func TestBeadReviewRequestChangesFindsFixStepOnCard(t *testing.T) {
	state := newFakeState(t)
	store := state.stores["myrig"]
	root, _ := store.Create(beads.Bead{Title: "card"})
	impl, _ := store.Create(beads.Bead{Title: "구현", Metadata: map[string]string{"pc.root_bead_id": root.ID, "pc.step_id": "inbox-card.implement"}})
	_ = store.Close(impl.ID)
	gate, _ := store.Create(beads.Bead{Title: "Gate: human x", Type: "gate", AwaitType: "human",
		Metadata: map[string]string{"pc.root_bead_id": root.ID}})
	h := newTestCityHandler(t, state)
	rec := reviewPost(t, h, state, "/bead/"+gate.ID+"/review", `{"decision":"request_changes","reason":"다시"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", rec.Code, rec.Body.String())
	}
	var resp BeadReviewResponse
	_ = json.NewDecoder(rec.Body).Decode(&resp)
	if resp.FixBead != impl.ID {
		t.Fatalf("fix_bead = %q, want implement step %s", resp.FixBead, impl.ID)
	}
	if b, _ := store.Get(impl.ID); b.Status == "closed" {
		t.Fatal("implement step was not reopened")
	}
}
