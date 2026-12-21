package events

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math/rand"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"
)

// sinceTestBase is the fixed reference instant the synthetic logs are built
// around, so every Since in these tests is deterministic.
var sinceTestBase = time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC)

// writeSinceLog writes a JSONL log of n events whose timestamps run roughly
// forward but are NOT monotonic: a slice of lines is stamped far in the past
// (back-dated writers), a few early lines are stamped in the future (clock
// stepped forward), and malformed / CRLF lines are mixed in. Every 37th event
// has the sparse type.
func writeSinceLog(t *testing.T, path string, firstSeq uint64, n int, rng *rand.Rand) {
	t.Helper()
	var buf bytes.Buffer
	for i := 0; i < n; i++ {
		seq := firstSeq + uint64(i)
		ts := sinceTestBase.Add(-48 * time.Hour).Add(time.Duration(i) * 10 * time.Second)
		switch r := rng.Intn(100); {
		case r < 5:
			ts = ts.Add(-time.Duration(rng.Intn(72)) * time.Hour) // back-dated
		case r < 7:
			ts = ts.Add(time.Duration(rng.Intn(90)) * time.Minute) // jumped ahead
		}
		typ := "common.type"
		if i%37 == 0 {
			typ = "sparse.type"
		}
		line, err := json.Marshal(Event{Seq: seq, Type: typ, Ts: ts, Actor: "a", Message: fmt.Sprintf("m-%d", i)})
		if err != nil {
			t.Fatal(err)
		}
		buf.Write(line)
		if i%101 == 0 {
			buf.WriteString("\r")
		}
		buf.WriteString("\n")
		if i%211 == 0 {
			buf.WriteString("{not json\n")
		}
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o644)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.Write(buf.Bytes()); err != nil {
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
}

// referenceRead is the unoptimized answer: a full read without Since (so no
// timestamp cut applies) filtered in memory with the same predicate.
func referenceRead(t *testing.T, path string, filter Filter) []Event {
	t.Helper()
	noSince := filter
	noSince.Since = time.Time{}
	noSince.Limit = 0
	all, err := ReadFiltered(path, noSince)
	if err != nil {
		t.Fatalf("reference read: %v", err)
	}
	return ApplyFilter(all, filter)
}

func tailOf(evts []Event, n int) []Event {
	if len(evts) > n {
		return evts[len(evts)-n:]
	}
	return evts
}

func assertSinceReadsMatch(t *testing.T, path string, filter Filter) {
	t.Helper()
	want := referenceRead(t, path, filter)
	// Tail first: a tail read that walks past the probe builds the index the
	// forward read below then cuts with.
	for _, limit := range []int{1, 3, 101} {
		tail, err := ReadFilteredTail(path, filter, limit)
		if err != nil {
			t.Fatalf("ReadFilteredTail: %v", err)
		}
		if !reflect.DeepEqual(normalizeEvents(tail), normalizeEvents(tailOf(want, limit))) {
			t.Fatalf("ReadFilteredTail(since=%s type=%q limit=%d) = %d events, reference %d",
				filter.Since, filter.Type, limit, len(tail), len(tailOf(want, limit)))
		}
	}
	got, err := ReadFiltered(path, filter)
	if err != nil {
		t.Fatalf("ReadFiltered(%+v): %v", filter, err)
	}
	if !reflect.DeepEqual(normalizeEvents(got), normalizeEvents(want)) {
		t.Fatalf("ReadFiltered(since=%s type=%q) = %d events, reference %d", filter.Since, filter.Type, len(got), len(want))
	}
}

// withSmallTailProbe makes the tail read build the index after a short walk,
// so the small fixtures here exercise the cut path.
func withSmallTailProbe(t *testing.T) {
	t.Helper()
	prev := sinceTailProbeBytes
	sinceTailProbeBytes = 16 * 1024
	t.Cleanup(func() { sinceTailProbeBytes = prev })
}

// normalizeEvents strips the monotonic clock / location so DeepEqual compares
// the decoded values only (both sides come from json, this is belt and braces).
func normalizeEvents(evts []Event) []Event {
	out := make([]Event, len(evts))
	for i, e := range evts {
		e.Ts = e.Ts.UTC()
		out[i] = e
	}
	return out
}

func sinceProbes() []time.Time {
	return []time.Time{
		sinceTestBase.Add(-72 * time.Hour),
		sinceTestBase.Add(-49 * time.Hour),
		sinceTestBase.Add(-30 * time.Hour),
		sinceTestBase.Add(-25 * time.Hour),
		sinceTestBase.Add(-24*time.Hour - 30*time.Minute),
		sinceTestBase.Add(-24*time.Hour - time.Minute),
		sinceTestBase.Add(-24 * time.Hour),
		sinceTestBase,
		sinceTestBase.Add(10 * time.Hour),
	}
}

// TestSinceCutMatchesFullScanOnNonMonotonicLog is the equivalence gate: with
// back-dated and forward-jumped timestamps scattered through the log, every
// Since (with and without a sparse Type, BeforeSeq and AfterSeq) returns
// exactly what an uncut full scan returns.
func TestSinceCutMatchesFullScanOnNonMonotonicLog(t *testing.T) {
	withSmallTailProbe(t)
	path := filepath.Join(t.TempDir(), "events.jsonl")
	// ~17k events of ~130 bytes spans several index blocks.
	writeSinceLog(t, path, 1, 17000, rand.New(rand.NewSource(1)))

	for _, since := range sinceProbes() {
		for _, f := range []Filter{
			{Since: since},
			{Since: since, Type: "sparse.type"},
			{Since: since, Type: "sparse.type", BeforeSeq: 12000},
			{Since: since, AfterSeq: 9000},
			{Since: since, Type: "no.such.type"},
		} {
			assertSinceReadsMatch(t, path, f)
		}
	}
}

// TestSinceCutKeepsEarlyFutureStampedEvent pins the non-monotonic guarantee
// directly: one event near the head carries the newest timestamp of the log;
// a Since just below it must still return it, so the cut falls back to its
// block instead of trusting the time order of the surrounding lines.
func TestSinceCutKeepsEarlyFutureStampedEvent(t *testing.T) {
	withSmallTailProbe(t)
	path := filepath.Join(t.TempDir(), "events.jsonl")
	var buf bytes.Buffer
	for i := 0; i < 6000; i++ {
		ts := sinceTestBase.Add(-48 * time.Hour).Add(time.Duration(i) * time.Second)
		typ := "common.type"
		if i == 3 {
			ts = sinceTestBase.Add(time.Hour)
			typ = "sparse.type"
		}
		line, _ := json.Marshal(Event{Seq: uint64(i + 1), Type: typ, Ts: ts, Actor: "a", Message: string(bytes.Repeat([]byte("x"), 100))})
		buf.Write(line)
		buf.WriteByte('\n')
	}
	if err := os.WriteFile(path, buf.Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}
	f := Filter{Since: sinceTestBase, Type: "sparse.type"}
	tail, err := ReadFilteredTail(path, f, 10)
	if err != nil || len(tail) != 1 || tail[0].Seq != 4 {
		t.Fatalf("ReadFilteredTail = %v, %v; want seq 4", tail, err)
	}
	got, err := ReadFiltered(path, f)
	if err != nil || len(got) != 1 || got[0].Seq != 4 {
		t.Fatalf("ReadFiltered = %v, %v; want the single early future-stamped event (seq 4)", got, err)
	}
}

// TestSinceIndexBuiltOnlyBySparseTail pins the cost model: a forward read and
// a tail read that fills its page inside the probe window leave no index
// behind (they read exactly what they did before); a tail read that walks past
// the probe builds it, and later reads of the same file reuse it.
func TestSinceIndexBuiltOnlyBySparseTail(t *testing.T) {
	path := filepath.Join(t.TempDir(), "events.jsonl")
	writeSinceLog(t, path, 1, 17000, rand.New(rand.NewSource(8)))
	since := sinceTestBase.Add(-25 * time.Hour)
	warm := func() bool {
		f, err := os.Open(path)
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close() //nolint:errcheck
		_, ok := sinceScanStart(path, f, since, false)
		return ok
	}
	if _, err := ReadFiltered(path, Filter{Since: since, Type: "sparse.type"}); err != nil {
		t.Fatal(err)
	}
	if _, err := ReadFilteredTail(path, Filter{Since: since}, 10); err != nil {
		t.Fatal(err)
	}
	if warm() {
		t.Fatal("forward read or dense tail read built the index")
	}
	withSmallTailProbe(t)
	if _, err := ReadFilteredTail(path, Filter{Since: since, Type: "no.such.type"}, 10); err != nil {
		t.Fatal(err)
	}
	if !warm() {
		t.Fatal("sparse tail read past the probe did not build the index")
	}
}

// TestSinceIndexSkipsOlderPrefix proves the cut actually moves: on a log whose
// timestamps are ordered, a recent Since starts well inside the file.
func TestSinceIndexSkipsOlderPrefix(t *testing.T) {
	path := filepath.Join(t.TempDir(), "events.jsonl")
	writeSinceLog(t, path, 1, 17000, rand.New(rand.NewSource(2)))
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close() //nolint:errcheck
	st, _ := f.Stat()
	cut, ok := sinceScanStart(path, f, sinceTestBase.Add(-25*time.Hour), true)
	if !ok {
		t.Fatal("index build failed")
	}
	if cut <= 0 || cut >= st.Size() {
		t.Fatalf("cut = %d, want strictly inside (0, %d)", cut, st.Size())
	}
	if cut != 0 {
		// The cut is a line boundary.
		b := make([]byte, 1)
		if _, err := f.ReadAt(b, cut-1); err != nil || b[0] != '\n' {
			t.Fatalf("cut %d is not a line boundary", cut)
		}
	}
	if got, ok := sinceScanStart(path, f, time.Time{}, true); ok || got != 0 {
		t.Fatalf("zero Since cut = %d, want 0", got)
	}
}

// TestSinceIndexIncrementalAppend extends a warm index with appended lines —
// including a partial trailing line that is completed later and an appended
// back-dated event — and checks every read stays equal to the full scan.
func TestSinceIndexIncrementalAppend(t *testing.T) {
	withSmallTailProbe(t)
	path := filepath.Join(t.TempDir(), "events.jsonl")
	rng := rand.New(rand.NewSource(3))
	writeSinceLog(t, path, 1, 8000, rng)
	since := sinceTestBase.Add(-30 * time.Hour)
	assertSinceReadsMatch(t, path, Filter{Since: since, Type: "sparse.type"})

	// Partial line: a writer mid-append. It must not be indexed as complete.
	fh, err := os.OpenFile(path, os.O_WRONLY|os.O_APPEND, 0o644)
	if err != nil {
		t.Fatal(err)
	}
	late, _ := json.Marshal(Event{Seq: 8001, Type: "sparse.type", Ts: sinceTestBase.Add(2 * time.Hour), Actor: "a"})
	half := len(late) / 2
	if _, err := fh.Write(late[:half]); err != nil {
		t.Fatal(err)
	}
	assertSinceReadsMatch(t, path, Filter{Since: since, Type: "sparse.type"})
	if _, err := fh.Write(append(late[half:], '\n')); err != nil {
		t.Fatal(err)
	}
	old, _ := json.Marshal(Event{Seq: 8002, Type: "sparse.type", Ts: sinceTestBase.Add(-200 * time.Hour), Actor: "a"})
	if _, err := fh.Write(append(old, '\n')); err != nil {
		t.Fatal(err)
	}
	if err := fh.Close(); err != nil {
		t.Fatal(err)
	}
	writeSinceLog(t, path, 8003, 3000, rng)
	for _, s := range sinceProbes() {
		assertSinceReadsMatch(t, path, Filter{Since: s, Type: "sparse.type"})
		assertSinceReadsMatch(t, path, Filter{Since: s})
	}
	got, err := ReadFiltered(path, Filter{Since: sinceTestBase.Add(time.Hour), Type: "sparse.type"})
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, e := range got {
		if e.Seq == 8001 {
			found = true
		}
	}
	if !found {
		t.Fatalf("event completed after the index warmed (seq 8001) missing from %v", got)
	}
}

// TestSinceIndexRebuildsOnReplacementAndRewrite covers the ways the indexed
// bytes can stop being a prefix of the file: the path renamed away and
// recreated (rotation: new inode), and the same inode truncated and rewritten
// with different, longer content (fingerprint mismatch).
func TestSinceIndexRebuildsOnReplacementAndRewrite(t *testing.T) {
	withSmallTailProbe(t)
	dir := t.TempDir()
	path := filepath.Join(dir, "events.jsonl")
	writeSinceLog(t, path, 1, 9000, rand.New(rand.NewSource(4)))
	since := sinceTestBase.Add(-25 * time.Hour)
	assertSinceReadsMatch(t, path, Filter{Since: since, Type: "sparse.type"})

	// Rotation shape: rename away, fresh file at the path.
	if err := os.Rename(path, filepath.Join(dir, "old.jsonl")); err != nil {
		t.Fatal(err)
	}
	writeSinceLog(t, path, 9001, 4000, rand.New(rand.NewSource(5)))
	assertSinceReadsMatch(t, path, Filter{Since: since, Type: "sparse.type"})
	assertSinceReadsMatch(t, path, Filter{Since: sinceTestBase.Add(-49 * time.Hour)})

	// Same inode, rewritten with all-new (and newer-stamped) content that is
	// longer than what was indexed: only the fingerprints can tell.
	fh, err := os.OpenFile(path, os.O_WRONLY, 0o644)
	if err != nil {
		t.Fatal(err)
	}
	if err := fh.Truncate(0); err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	for i := 0; i < 20000; i++ {
		line, _ := json.Marshal(Event{Seq: uint64(50000 + i), Type: "sparse.type", Ts: sinceTestBase.Add(time.Duration(i) * time.Second), Actor: "z"})
		buf.Write(line)
		buf.WriteByte('\n')
	}
	if _, err := fh.WriteAt(buf.Bytes(), 0); err != nil {
		t.Fatal(err)
	}
	if err := fh.Close(); err != nil {
		t.Fatal(err)
	}
	f := Filter{Since: sinceTestBase, Type: "sparse.type"}
	assertSinceReadsMatch(t, path, f)
	got, err := ReadFiltered(path, f)
	if err != nil || len(got) != 20000 {
		t.Fatalf("after same-inode rewrite got %d events (%v), want 20000", len(got), err)
	}
}

// TestSinceReadsAcrossRecorderRotation drives a real FileRecorder with
// caller-supplied non-monotonic timestamps across forced rotations and checks
// the in-flight-aware read and the tail read during and after compression
// against the full uncut read.
func TestSinceReadsAcrossRecorderRotation(t *testing.T) {
	withSmallTailProbe(t)
	dir := t.TempDir()
	path := filepath.Join(dir, "events.jsonl")
	rec, err := NewFileRecorder(path, &bytes.Buffer{})
	if err != nil {
		t.Fatal(err)
	}
	defer rec.Close() //nolint:errcheck
	now := time.Now()
	rng := rand.New(rand.NewSource(6))
	record := func(n int) {
		for i := 0; i < n; i++ {
			ts := now.Add(-3 * time.Hour).Add(time.Duration(i) * time.Second)
			if rng.Intn(20) == 0 {
				ts = now.Add(-time.Duration(rng.Intn(10)) * time.Hour)
			}
			typ := "common.type"
			if i%41 == 0 {
				typ = "sparse.type"
			}
			rec.Record(Event{Type: typ, Ts: ts, Actor: "a"})
		}
	}
	check := func(label string) {
		t.Helper()
		for _, since := range []time.Time{now.Add(-4 * time.Hour), now.Add(-2 * time.Hour), now.Add(-time.Hour), now.Add(-time.Minute)} {
			for _, typ := range []string{"", "sparse.type"} {
				f := Filter{Since: since, Type: typ}
				noSince := f
				noSince.Since = time.Time{}
				all, err := rec.ListInFlight(noSince)
				if err != nil {
					t.Fatal(err)
				}
				want := ApplyFilter(all, f)
				got, err := rec.ListInFlight(f)
				if err != nil {
					t.Fatal(err)
				}
				if !reflect.DeepEqual(normalizeEvents(got), normalizeEvents(want)) {
					t.Fatalf("%s: ListInFlight(since=%s type=%q) = %d events, want %d", label, since, typ, len(got), len(want))
				}
			}
		}
	}
	record(3000)
	check("before rotation")
	res, err := rec.ForceRotate()
	if err != nil {
		t.Fatal(err)
	}
	record(2000)
	check("compression window")
	if res.Done != nil {
		<-res.Done
	}
	check("after compression")
	record(1000)
	check("after more appends")
}
