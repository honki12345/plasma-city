package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"

	"github.com/honki12345/plasma-city/internal/beads"
)

// The mail thread panel finds the card a conversation belongs to by the
// card's inbox.thread metadata: GET /beads?metadata=inbox.thread=<thread>.
func TestBeadListMetadataFilter(t *testing.T) {
	state := newFakeState(t)
	store := state.stores["myrig"]
	card, err := store.Create(beads.Bead{Title: "Request card", Type: "task", Metadata: map[string]string{"inbox.thread": "thread-abc"}})
	if err != nil {
		t.Fatal(err)
	}
	store.Create(beads.Bead{Title: "Other card", Type: "task", Metadata: map[string]string{"inbox.thread": "thread-xyz"}}) //nolint:errcheck
	store.Create(beads.Bead{Title: "No thread", Type: "task"})                                                             //nolint:errcheck
	h := newTestCityHandler(t, state)

	for _, all := range []string{"", "&all=true"} {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest("GET", cityURL(state, "/beads?metadata="+url.QueryEscape("inbox.thread=thread-abc")+all), nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d; body %s", rec.Code, rec.Body.String())
		}
		var resp struct {
			Items []beads.Bead `json:"items"`
			Total int          `json:"total"`
		}
		json.NewDecoder(rec.Body).Decode(&resp) //nolint:errcheck
		if resp.Total != 1 || len(resp.Items) != 1 || resp.Items[0].ID != card.ID {
			t.Fatalf("metadata filter%s: total %d items %+v, want only %s", all, resp.Total, resp.Items, card.ID)
		}
	}
}

func TestBeadListMetadataFilterRejectsMissingEquals(t *testing.T) {
	state := newFakeState(t)
	h := newTestCityHandler(t, state)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", cityURL(state, "/beads?metadata=inbox.thread"), nil))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400; body %s", rec.Code, rec.Body.String())
	}
}
