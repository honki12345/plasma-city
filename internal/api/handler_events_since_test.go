package api

import (
	"bytes"
	"math/rand"
	"net/http"
	"path/filepath"
	"testing"
	"time"

	"github.com/honki12345/plasma-city/internal/events"
)

// TestEventListSinceSparseWalkOnFileRecorder walks GET /events?since=1h with a
// sparse type over a real file-backed log whose timestamps are not monotonic
// (back-dated and forward-jumped caller-supplied Ts) and that has been rotated
// mid-history. The since read takes the timestamp-index cut in the active log;
// the walk must still return exactly the events an uncut scan selects — every
// one once, in seq DESC — and the filtered total must count them all.
func TestEventListSinceSparseWalkOnFileRecorder(t *testing.T) {
	state := newFakeState(t)
	rec, err := events.NewFileRecorder(filepath.Join(t.TempDir(), "events.jsonl"), &bytes.Buffer{})
	if err != nil {
		t.Fatalf("NewFileRecorder: %v", err)
	}
	t.Cleanup(func() { _ = rec.Close() })
	state.eventProv = rec
	h := newTestCityHandler(t, state)

	now := time.Now()
	rng := rand.New(rand.NewSource(7))
	record := func(n int, from time.Time) {
		for i := 0; i < n; i++ {
			// Ordered stamps from `from`, 1s apart, with scattered back-dated
			// rows and a few jumped ahead — never within 10 minutes of the
			// since boundary, so the request's own time.Now cannot flip one.
			ts := from.Add(time.Duration(i) * time.Second)
			switch rng.Intn(25) {
			case 0:
				ts = now.Add(-5 * time.Hour)
			case 1:
				ts = now.Add(-20 * time.Minute)
			}
			if d := ts.Sub(now.Add(-time.Hour)); d > -10*time.Minute && d < 10*time.Minute {
				ts = now.Add(-2 * time.Hour)
			}
			typ := "common.type"
			if i%53 == 0 {
				typ = "sparse.type"
			}
			rec.Record(events.Event{Type: typ, Ts: ts, Actor: "a"})
		}
	}
	record(4000, now.Add(-4*time.Hour))
	res, err := rec.ForceRotate()
	if err != nil {
		t.Fatalf("ForceRotate: %v", err)
	}
	if res.Done != nil {
		<-res.Done
	}
	record(4000, now.Add(-2*time.Hour))
	record(1500, now.Add(-40*time.Minute))

	all, err := rec.ListInFlight(events.Filter{Type: "sparse.type"})
	if err != nil {
		t.Fatal(err)
	}
	want := map[uint64]bool{}
	for _, e := range all {
		if !e.Ts.Before(now.Add(-time.Hour)) {
			want[e.Seq] = true
		}
	}
	if len(want) < 10 {
		t.Fatalf("fixture too small: %d matching events", len(want))
	}

	seen := map[uint64]int{}
	cursor := ""
	var lastSeq uint64
	for pages := 0; ; pages++ {
		if pages > 100 {
			t.Fatal("walk did not terminate")
		}
		url := cityURL(state, "/events?since=1h&type=sparse.type&limit=7")
		if cursor != "" {
			url += "&cursor=" + cursor
		}
		resp := getList(t, h, url)
		if resp.Code != http.StatusOK {
			t.Fatalf("page %d: status %d body %s", pages, resp.Code, resp.Body.String())
		}
		items, total, next := decodeEventList(t, resp)
		if pages == 0 && next == "" && total != len(want) {
			t.Fatalf("single-page total = %d, want %d", total, len(want))
		}
		for _, e := range items {
			if lastSeq != 0 && e.Seq >= lastSeq {
				t.Fatalf("not seq DESC: %d after %d", e.Seq, lastSeq)
			}
			lastSeq = e.Seq
			seen[e.Seq]++
		}
		if next == "" {
			break
		}
		cursor = next
	}
	for seq := range want {
		if seen[seq] != 1 {
			t.Errorf("seq %d seen %d times, want 1", seq, seen[seq])
		}
	}
	for seq, c := range seen {
		if !want[seq] {
			t.Errorf("seq %d returned but does not match since=1h", seq)
		}
		if c > 1 {
			t.Errorf("seq %d duplicated", seq)
		}
	}

	// A sparse page that does not fill: the whole match set in one page, and
	// the filtered total counts every match.
	resp := getList(t, h, cityURL(state, "/events?since=1h&type=sparse.type&limit=500"))
	items, total, next := decodeEventList(t, resp)
	if next != "" || len(items) != len(want) || total != len(want) {
		t.Fatalf("limit=500: items=%d total=%d next=%q, want %d/%d/empty", len(items), total, next, len(want), len(want))
	}
}
