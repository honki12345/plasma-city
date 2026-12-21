package events

import (
	"bufio"
	"bytes"
	"encoding/json"
	"hash/fnv"
	"io"
	"os"
	"sync"
	"time"
)

// sinceIndexBlockBytes is the granularity of the active log's timestamp index.
// Each block covers at least this many bytes of whole lines and records the
// latest Ts among them. Smaller blocks cut a Since read closer to the true
// boundary; larger blocks keep the index smaller. 256 KiB keeps a 1 GiB log to
// ~4k entries while leaving at most one block of overscan.
const sinceIndexBlockBytes int64 = 256 * 1024

// sinceIndexMaxFiles bounds how many active logs the process-wide index cache
// tracks. A supervisor reads a handful of city logs; anything past the bound
// evicts an arbitrary entry, which only costs a rebuild on its next read.
const sinceIndexMaxFiles = 32

// sinceIndexFingerprintMax bounds the bytes hashed to fingerprint one line.
const sinceIndexFingerprintMax = 64 * 1024

// sinceTailProbeBytes is how far a Since tail read walks back before it pays
// for a cold index build. A recent window that fills the page within this many
// bytes (the common, dense case) never touches the index; a sparse filter that
// would otherwise walk the whole file builds it once and is cut from then on.
//
// A var so tests can exercise the index on small logs.
var sinceTailProbeBytes int64 = 8 * 1024 * 1024

// tsBlock is one contiguous run of whole lines in the active log.
type tsBlock struct {
	start int64     // byte offset of the block's first line
	end   int64     // byte offset just past the block's last newline
	maxTs time.Time // latest Ts among the block's decodable lines
	hasTs bool      // false when no line in the block decoded
}

// activeTsIndex is the incremental per-file index. It only ever covers whole
// newline-terminated lines, so a writer's in-progress line is never indexed.
type activeTsIndex struct {
	mu sync.Mutex

	inode   uint64
	indexed int64 // bytes covered; always just past a newline (or 0)
	blocks  []tsBlock

	headHash     uint64 // fingerprint of the first line
	lastStart    int64  // start offset of the last indexed line
	lastLineHash uint64 // fingerprint of the last indexed line
}

var sinceIndexCache = struct {
	mu      sync.Mutex
	entries map[string]*activeTsIndex
}{entries: make(map[string]*activeTsIndex)}

// sinceScanStart returns a byte offset in the active log f before which no
// event can satisfy Ts >= since. Callers scanning for a Since filter may start
// there instead of at 0. The offset is a line boundary and is valid for the
// file as it stands at the call (it may exceed a size the caller stat'ed
// earlier: everything before it is older than since either way).
//
// Event timestamps are NOT monotonic in the log (callers may supply their own
// Ts, clocks step), so the offset is never derived from a single line's time.
// It comes from a per-block max-Ts index: the result is the start of the first
// block whose latest Ts is at or after since, so every skipped block holds only
// events strictly older than since. An event with a late timestamp sitting
// early in the file pulls the cut back to its block — the read gets slower,
// never lossy.
//
// The index is cached per path and extended incrementally while the file is
// only appended to. It is rebuilt whenever the file identity (inode), the first
// line, or the last indexed line changes, or the file shrinks — rotation,
// truncation, or replacement. Any doubt returns 0, the existing full scan.
//
// With build false only an already-built index is used (extended over any
// appended bytes); a cold or invalidated index reports ok=false and costs
// nothing, so a one-off full read never pays for an index it will not reuse.
// With build true a cold index is built from the whole file first.
func sinceScanStart(path string, f *os.File, since time.Time, build bool) (cut int64, ok bool) {
	if since.IsZero() || f == nil {
		return 0, false
	}
	info, err := f.Stat()
	if err != nil {
		return 0, false
	}
	size := info.Size()
	inode := inodeOf(info)
	if inode == 0 || size <= 0 {
		return 0, false
	}
	idx := sinceIndexFor(path, build)
	if idx == nil {
		return 0, false
	}
	idx.mu.Lock()
	defer idx.mu.Unlock()
	if !idx.reusableLocked(f, inode, size) {
		if !build {
			return 0, false
		}
		idx.resetLocked(inode)
	}
	if size > idx.indexed {
		if err := idx.extendLocked(f, size); err != nil {
			idx.resetLocked(0)
			return 0, false
		}
	}
	return idx.cutLocked(since), true
}

// sinceIndexFor returns the cached index for path, creating it only when
// create is set (nil otherwise).
func sinceIndexFor(path string, create bool) *activeTsIndex {
	sinceIndexCache.mu.Lock()
	defer sinceIndexCache.mu.Unlock()
	if idx, ok := sinceIndexCache.entries[path]; ok {
		return idx
	}
	if !create {
		return nil
	}
	if len(sinceIndexCache.entries) >= sinceIndexMaxFiles {
		for k := range sinceIndexCache.entries {
			delete(sinceIndexCache.entries, k)
			break
		}
	}
	idx := &activeTsIndex{}
	sinceIndexCache.entries[path] = idx
	return idx
}

// cutLocked returns the start of the first block that may hold an event at or
// after since, or the indexed size when every indexed line is older (the
// unindexed suffix is always scanned).
func (x *activeTsIndex) cutLocked(since time.Time) int64 {
	for _, b := range x.blocks {
		if b.hasTs && !b.maxTs.Before(since) {
			return b.start
		}
	}
	return x.indexed
}

func (x *activeTsIndex) resetLocked(inode uint64) {
	x.inode = inode
	x.indexed = 0
	x.blocks = nil
	x.headHash = 0
	x.lastStart = 0
	x.lastLineHash = 0
}

// reusableLocked verifies the file is still the append-only continuation of the
// bytes already indexed: same inode, not shorter, and both the first line and
// the last indexed line are byte-identical to when they were indexed.
func (x *activeTsIndex) reusableLocked(f *os.File, inode uint64, size int64) bool {
	if x.inode != inode || x.indexed == 0 {
		return false
	}
	if size < x.indexed {
		return false
	}
	head, ok := lineHashAt(f, 0, size)
	if !ok || head != x.headHash {
		return false
	}
	last, ok := lineHashAt(f, x.lastStart, size)
	return ok && last == x.lastLineHash
}

// lineHashAt fingerprints the newline-terminated line starting at off.
func lineHashAt(f *os.File, off, size int64) (uint64, bool) {
	n := size - off
	if n <= 0 {
		return 0, false
	}
	if n > sinceIndexFingerprintMax {
		n = sinceIndexFingerprintMax
	}
	buf := make([]byte, n)
	read, err := f.ReadAt(buf, off)
	if err != nil && err != io.EOF {
		return 0, false
	}
	buf = buf[:read]
	if i := bytes.IndexByte(buf, '\n'); i >= 0 {
		buf = buf[:i+1]
	}
	h := fnv.New64a()
	_, _ = h.Write(buf)
	return h.Sum64(), true
}

// extendLocked indexes the whole lines between x.indexed and size.
func (x *activeTsIndex) extendLocked(f *os.File, size int64) error {
	r := bufio.NewReaderSize(io.NewSectionReader(f, x.indexed, size-x.indexed), 256*1024)
	pos := x.indexed
	for {
		line, err := r.ReadBytes('\n')
		if len(line) > 0 && line[len(line)-1] == '\n' {
			x.addLineLocked(pos, line)
			pos += int64(len(line))
		}
		if err != nil {
			if err == io.EOF {
				return nil
			}
			return err
		}
	}
}

func (x *activeTsIndex) addLineLocked(start int64, line []byte) {
	end := start + int64(len(line))
	if start == 0 {
		x.headHash = hashLine(line)
	}
	x.lastStart = start
	x.lastLineHash = hashLine(line)
	x.indexed = end

	n := len(x.blocks)
	if n == 0 || x.blocks[n-1].end-x.blocks[n-1].start >= sinceIndexBlockBytes {
		x.blocks = append(x.blocks, tsBlock{start: start, end: start})
		n++
	}
	b := &x.blocks[n-1]
	b.end = end
	// Decode exactly the field matchesFilter compares, with the same decoder
	// and tag as Event. A line the reader would skip as malformed may still
	// contribute its Ts here, which only widens the scanned range.
	var probe struct {
		Ts time.Time `json:"ts"`
	}
	trimmed := bytes.TrimSuffix(bytes.TrimSuffix(line, []byte{'\n'}), []byte{'\r'})
	if json.Unmarshal(trimmed, &probe) != nil {
		return
	}
	if !b.hasTs || probe.Ts.After(b.maxTs) {
		b.maxTs = probe.Ts
		b.hasTs = true
	}
}

func hashLine(line []byte) uint64 {
	if len(line) > sinceIndexFingerprintMax {
		line = line[:sinceIndexFingerprintMax]
	}
	h := fnv.New64a()
	_, _ = h.Write(line)
	return h.Sum64()
}
