package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/honki12345/plasma-city/internal/events"
)

// packTabCountingFixture declares one tab whose script counts its runs in a
// file and prints the count, so a test can tell a kept document from a fresh
// render.
func packTabCountingFixture(t *testing.T) (*fakeState, *Server, http.Handler, func() int) {
	t.Helper()
	oldInterval := packTabRefreshMinInterval
	packTabRefreshMinInterval = 0
	t.Cleanup(func() { packTabRefreshMinInterval = oldInterval })
	state := newFakeState(t)
	counter := filepath.Join(t.TempDir(), "runs")
	script := "#!/bin/sh\nn=$(cat '" + counter + "' 2>/dev/null || echo 0)\nn=$((n+1))\necho $n > '" + counter + "'\nprintf '<!doctype html><p>run %s</p>' $n\n"
	state.cfg.FormulaLayers.City = []string{writePackTabPack(t,
		map[string]string{"card-flow": packTabFormula("card-flow", `dashboard_tab = "../assets/ui/board.sh"
dashboard_tab_id = "board"`)},
		map[string]string{"board.sh": script},
	)}
	srv := New(state)
	h := newTestCityHandlerWith(t, state, srv)
	t.Cleanup(srv.waitForBackground)
	runs := func() int {
		b, err := os.ReadFile(counter)
		if err != nil {
			return 0
		}
		n, _ := strconv.Atoi(strings.TrimSpace(string(b)))
		return n
	}
	return state, srv, h, runs
}

func readPackTabDocument(t *testing.T, state *fakeState, h http.Handler) string {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, cityURL(state, "/pack-tabs/board/document"), nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", rec.Code, rec.Body.String())
	}
	return rec.Body.String()
}

func recordBeadEvent(state *fakeState, typ, issueType string) {
	payload, _ := json.Marshal(map[string]any{"id": "ca-1", "issue_type": issueType})
	state.eventProv.Record(events.Event{Type: typ, Actor: "test", Subject: "ca-1", Payload: payload})
}

func TestPackTabDocumentKeptUntilABeadChanges(t *testing.T) {
	state, srv, h, runs := packTabCountingFixture(t)

	if got := readPackTabDocument(t, state, h); !strings.Contains(got, "run 1") {
		t.Fatalf("first read = %q, want run 1", got)
	}
	if got := readPackTabDocument(t, state, h); !strings.Contains(got, "run 1") || runs() != 1 {
		t.Fatalf("second read = %q after %d runs, want the kept run 1", got, runs())
	}

	// Session liveness churn is not a change for the screen.
	recordBeadEvent(state, events.BeadUpdated, "session")
	state.eventProv.Record(events.Event{Type: "session.woke", Actor: "test"})
	if got := readPackTabDocument(t, state, h); !strings.Contains(got, "run 1") {
		t.Fatalf("after session event = %q, want the kept run 1", got)
	}
	srv.waitForBackground()
	if runs() != 1 {
		t.Fatalf("runs = %d after a session-only change, want 1", runs())
	}

	// A work bead changed: the kept copy is still served at once, and the
	// rebuild lands for the next read.
	recordBeadEvent(state, events.BeadClosed, "task")
	if got := readPackTabDocument(t, state, h); !strings.Contains(got, "run 1") {
		t.Fatalf("read right after the change = %q, want the kept run 1 (rebuild in background)", got)
	}
	srv.waitForBackground()
	if got := readPackTabDocument(t, state, h); !strings.Contains(got, "run 2") || runs() != 2 {
		t.Fatalf("read after rebuild = %q after %d runs, want run 2", got, runs())
	}
}

func TestPackTabDocumentTooOldWaitsForRebuild(t *testing.T) {
	old := packTabServeStaleFor
	packTabServeStaleFor = 0
	t.Cleanup(func() { packTabServeStaleFor = old })
	state, _, h, _ := packTabCountingFixture(t)

	readPackTabDocument(t, state, h)
	recordBeadEvent(state, events.BeadUpdated, "task")
	if got := readPackTabDocument(t, state, h); !strings.Contains(got, "run 2") {
		t.Fatalf("read = %q, want a fresh run 2 instead of a too-old copy", got)
	}
}

func TestPackTabDocumentRebuiltAfterMaxAge(t *testing.T) {
	old := packTabMaxAge
	packTabMaxAge = 0
	t.Cleanup(func() { packTabMaxAge = old })
	state, srv, h, runs := packTabCountingFixture(t)

	readPackTabDocument(t, state, h)
	readPackTabDocument(t, state, h)
	srv.waitForBackground()
	if runs() != 2 {
		t.Fatalf("runs = %d, want a rebuild once the copy is past its max age", runs())
	}
}

func TestPackTabsListBuildsDocumentsAhead(t *testing.T) {
	state, srv, h, runs := packTabCountingFixture(t)

	var list PackTabsResponse
	req := httptest.NewRequest(http.MethodGet, cityURL(state, "/pack-tabs"), nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || json.NewDecoder(rec.Body).Decode(&list) != nil || len(list.Tabs) != 1 {
		t.Fatalf("list = %d %+v", rec.Code, list)
	}
	srv.waitForBackground()
	if runs() != 1 {
		t.Fatalf("runs after listing = %d, want the document built ahead", runs())
	}
	if got := readPackTabDocument(t, state, h); !strings.Contains(got, "run 1") || runs() != 1 {
		t.Fatalf("open = %q after %d runs, want the prebuilt run 1", got, runs())
	}
}

func TestPackTabFailureIsNotKept(t *testing.T) {
	state := newFakeState(t)
	flag := filepath.Join(t.TempDir(), "ok")
	state.cfg.FormulaLayers.City = []string{writePackTabPack(t,
		map[string]string{"card-flow": packTabFormula("card-flow", `dashboard_tab = "../assets/ui/board.sh"
dashboard_tab_id = "board"`)},
		map[string]string{"board.sh": "#!/bin/sh\n[ -f '" + flag + "' ] || { echo broken >&2; exit 3; }\necho '<!doctype html><p>ok</p>'\n"},
	)}
	srv := New(state)
	h := newTestCityHandlerWith(t, state, srv)
	t.Cleanup(srv.waitForBackground)

	if got := readPackTabDocument(t, state, h); !strings.Contains(got, "broken") {
		t.Fatalf("failing read = %q", got)
	}
	if err := os.WriteFile(flag, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if got := readPackTabDocument(t, state, h); !strings.Contains(got, "<p>ok</p>") {
		t.Fatalf("read after the fix = %q, want the script run again", got)
	}
}

func TestPackTabConcurrentReadsShareOneBuild(t *testing.T) {
	state, srv, h, runs := packTabCountingFixture(t)
	done := make(chan string, 4)
	for i := 0; i < 4; i++ {
		go func() {
			req := httptest.NewRequest(http.MethodGet, cityURL(state, "/pack-tabs/board/document"), nil)
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)
			done <- rec.Body.String()
		}()
	}
	for i := 0; i < 4; i++ {
		select {
		case got := <-done:
			if !strings.Contains(got, "run ") {
				t.Fatalf("read = %q", got)
			}
		case <-time.After(20 * time.Second):
			t.Fatal("reads did not finish")
		}
	}
	srv.waitForBackground()
	if runs() != 1 {
		t.Fatalf("runs = %d for 4 concurrent cold reads, want them to share one build", runs())
	}
}
