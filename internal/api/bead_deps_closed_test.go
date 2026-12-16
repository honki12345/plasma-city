package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/honki12345/plasma-city/internal/beads"
)

// GET /bead/{id}/deps listed only open children, so a request whose children
// had all finished read as having none. all=true includes closed children;
// the default stays open-only for existing callers.
func TestBeadDepsAllIncludesClosedChildren(t *testing.T) {
	state := newFakeState(t)
	store := state.stores["myrig"]
	parent, err := store.Create(beads.Bead{Title: "request"})
	if err != nil {
		t.Fatalf("Create(parent): %v", err)
	}
	open, err := store.Create(beads.Bead{Title: "open child", ParentID: parent.ID})
	if err != nil {
		t.Fatalf("Create(open): %v", err)
	}
	done, err := store.Create(beads.Bead{Title: "done child", ParentID: parent.ID})
	if err != nil {
		t.Fatalf("Create(done): %v", err)
	}
	if err := store.Close(done.ID); err != nil {
		t.Fatalf("Close(done): %v", err)
	}
	h := newTestCityHandler(t, state)

	children := func(query string) []string {
		t.Helper()
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest("GET", cityURL(state, "/bead/")+parent.ID+"/deps"+query, nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("deps%s status = %d body=%s", query, rec.Code, rec.Body.String())
		}
		var resp struct {
			Children []beads.Bead `json:"children"`
		}
		if err := json.NewDecoder(rec.Body).Decode(&resp); err != nil {
			t.Fatalf("decode: %v", err)
		}
		ids := make([]string, 0, len(resp.Children))
		for _, c := range resp.Children {
			ids = append(ids, c.ID)
		}
		return ids
	}

	if got := children(""); len(got) != 1 || got[0] != open.ID {
		t.Fatalf("default deps = %v, want only the open child %s", got, open.ID)
	}
	got := children("?all=true")
	if len(got) != 2 || !(contains(got, open.ID) && contains(got, done.ID)) {
		t.Fatalf("deps?all=true = %v, want both %s and %s", got, open.ID, done.ID)
	}
}

// external_ref (a PR URL) round-trips through create and get so the
// dashboard can render it.
func TestBeadExternalRefRoundTrip(t *testing.T) {
	state := newFakeState(t)
	h := newTestCityHandler(t, state)
	body := `{"rig":"myrig","title":"with pr","external_ref":"https://github.com/example/repo/pull/7"}`
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, newPostRequest(cityURL(state, "/beads"), bytes.NewBufferString(body)))
	if rec.Code != http.StatusCreated {
		t.Fatalf("create status = %d body=%s", rec.Code, rec.Body.String())
	}
	var created beads.Bead
	if err := json.NewDecoder(rec.Body).Decode(&created); err != nil {
		t.Fatalf("decode create: %v", err)
	}
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", cityURL(state, "/bead/")+created.ID, nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("get status = %d body=%s", rec.Code, rec.Body.String())
	}
	var got beads.Bead
	if err := json.NewDecoder(rec.Body).Decode(&got); err != nil {
		t.Fatalf("decode get: %v", err)
	}
	if got.ExternalRef != "https://github.com/example/repo/pull/7" {
		t.Fatalf("external_ref = %q", got.ExternalRef)
	}
}

func contains(xs []string, want string) bool {
	for _, x := range xs {
		if x == want {
			return true
		}
	}
	return false
}
