package api

import (
	"context"
	"encoding/json"
	"log"
	"runtime/debug"
	"strings"
	"sync"
	"time"

	"github.com/honki12345/plasma-city/internal/events"
)

// Pack tab documents are kept ready instead of rendered on every read. A
// pack script that reads the city's beads can take seconds (calabii,
// 2026-12-21: the inbox pack's 판정 표 ran `pc bd` seven times, 4-9 s per
// read, and the progress screen re-reads it every 30 s while open). The
// supervisor now keeps the last good document per tab and:
//
//   - serves it at once while no bead changed since it was built;
//   - after a bead change, still serves it at once and rebuilds it in the
//     background, so the dashboard's next read (it re-reads on change) gets
//     the new one — unless it is older than packTabServeStaleFor, then the
//     read waits for a rebuild so an old screen is never shown as current;
//   - builds it ahead of time when the dashboard lists the tabs (every
//     dashboard load), so the first open of the tab is usually ready too.
//
// "A bead changed" is read from the city event log (bead.created / updated /
// closed / deleted, excluding session beads, whose liveness churn says
// nothing about work). Only successful renders are kept; a failing script
// runs on every read as before. Builds are coalesced per tab and use their
// own deadline, so a closed browser tab never cancels a build others wait on.

// packTabServeStaleFor is how old a document may be and still be served while
// a newer one builds in the background.
var packTabServeStaleFor = 2 * time.Minute

// packTabMaxAge rebuilds a document even without a bead change (pack rules
// and instruction files can change on disk without an event).
var packTabMaxAge = 5 * time.Minute

// packTabRefreshMinInterval spaces background rebuilds of one tab, so a busy
// city (a bead event every second) costs at most one render per interval.
var packTabRefreshMinInterval = 10 * time.Second

// packTabScanMaxEvents bounds the incremental event scan; a longer gap is
// treated as "something changed" without reading it.
const packTabScanMaxEvents = 5000

type packTabDoc struct {
	resp    PackTabResponse
	script  string
	mark    uint64
	builtAt time.Time
}

type packTabBuild struct {
	done chan struct{}
	resp PackTabResponse
}

// packTabCache is the per-city-server document store.
type packTabCache struct {
	mu        sync.Mutex
	docs      map[string]packTabDoc
	builds    map[string]*packTabBuild
	lastStart map[string]time.Time

	// Bead-change mark: the seq of the newest relevant bead event seen,
	// scanned incrementally from scannedSeq.
	markMu     sync.Mutex
	scanned    bool
	scannedSeq uint64
	mark       uint64
}

// packTabBeadMark returns a value that changes whenever a relevant bead event
// is recorded. With no event log it is always 0 (documents then refresh on
// packTabMaxAge only).
func (s *Server) packTabBeadMark() uint64 {
	ep := s.state.EventProvider()
	if ep == nil {
		return 0
	}
	latest, err := ep.LatestSeq()
	if err != nil {
		return 0
	}
	c := &s.packTabs
	c.markMu.Lock()
	defer c.markMu.Unlock()
	switch {
	case !c.scanned:
		// First look: everything so far is "before".
		c.scanned, c.scannedSeq, c.mark = true, latest, latest
	case latest < c.scannedSeq:
		// Event log replaced (city restart, rotation reset): start over.
		c.scannedSeq, c.mark = latest, latest
	case latest > c.scannedSeq && latest-c.scannedSeq > packTabScanMaxEvents:
		c.scannedSeq, c.mark = latest, latest
	case latest > c.scannedSeq:
		evs, err := ep.List(events.Filter{AfterSeq: c.scannedSeq})
		if err != nil {
			c.scannedSeq, c.mark = latest, latest
			break
		}
		for _, e := range evs {
			if e.Seq > c.mark && packTabRelevantEvent(e) {
				c.mark = e.Seq
			}
			if e.Seq > c.scannedSeq {
				c.scannedSeq = e.Seq
			}
		}
		if latest > c.scannedSeq {
			c.scannedSeq = latest
		}
	}
	return c.mark
}

// packTabRelevantEvent reports whether e may change what a pack screen shows.
func packTabRelevantEvent(e events.Event) bool {
	switch e.Type {
	case events.BeadCreated, events.BeadUpdated, events.BeadClosed, events.BeadDeleted:
	default:
		return false
	}
	var p struct {
		IssueType string `json:"issue_type"`
		Type      string `json:"type"`
	}
	if len(e.Payload) > 0 && json.Unmarshal(e.Payload, &p) == nil {
		if strings.TrimSpace(p.IssueType) == "session" || strings.TrimSpace(p.Type) == "session" {
			return false
		}
	}
	return true
}

// packTabDocument returns the tab's document, from the kept copy when it is
// fresh enough (see the file comment).
func (s *Server) packTabDocument(d packTabDecl) PackTabResponse {
	if d.Script == "" {
		return PackTabResponse{ID: d.ID, Label: d.Label,
			Error: packTabScriptMetadataKey + " " + d.raw + ": not found in any formula layer"}
	}
	mark := s.packTabBeadMark()
	c := &s.packTabs
	c.mu.Lock()
	doc, ok := c.docs[d.ID]
	c.mu.Unlock()
	if ok && doc.script == d.Script {
		age := time.Since(doc.builtAt)
		if doc.mark == mark && age < packTabMaxAge {
			return packTabLabelled(doc.resp, d)
		}
		if age < packTabServeStaleFor {
			s.refreshPackTab(d, false)
			return packTabLabelled(doc.resp, d)
		}
	}
	return s.buildPackTab(d, mark)
}

// prewarmPackTabs builds every declared tab whose kept copy is missing or
// out of date, in the background.
func (s *Server) prewarmPackTabs(decls []packTabDecl) {
	if len(decls) == 0 {
		return
	}
	mark := s.packTabBeadMark()
	c := &s.packTabs
	for _, d := range decls {
		if d.Script == "" {
			continue
		}
		c.mu.Lock()
		doc, ok := c.docs[d.ID]
		c.mu.Unlock()
		if ok && doc.script == d.Script && doc.mark == mark && time.Since(doc.builtAt) < packTabMaxAge {
			continue
		}
		s.refreshPackTab(d, true)
	}
}

// refreshPackTab starts a background build unless one is running or one
// started within packTabRefreshMinInterval. cold reports that nothing usable
// is kept, which skips the interval (a first build is never held back).
func (s *Server) refreshPackTab(d packTabDecl, cold bool) {
	c := &s.packTabs
	c.mu.Lock()
	_, running := c.builds[d.ID]
	recent := time.Since(c.lastStart[d.ID]) < packTabRefreshMinInterval
	c.mu.Unlock()
	if running || (recent && !cold) {
		return
	}
	s.backgroundTasks.Add(1)
	go func() {
		defer s.backgroundTasks.Done()
		defer func() {
			if r := recover(); r != nil {
				log.Printf("api: panic in background pack tab build %q: %v\n%s", d.ID, r, debug.Stack())
			}
		}()
		s.buildPackTab(d, s.packTabBeadMark())
	}()
}

// buildPackTab runs the script once (joining a build already running for the
// tab) and keeps a successful result under mark — the bead mark read before
// the script started, so a change during the run still marks it stale.
func (s *Server) buildPackTab(d packTabDecl, mark uint64) PackTabResponse {
	c := &s.packTabs
	c.mu.Lock()
	if b, ok := c.builds[d.ID]; ok {
		c.mu.Unlock()
		<-b.done
		return packTabLabelled(b.resp, d)
	}
	if c.builds == nil {
		c.builds = map[string]*packTabBuild{}
		c.lastStart = map[string]time.Time{}
		c.docs = map[string]packTabDoc{}
	}
	b := &packTabBuild{done: make(chan struct{})}
	c.builds[d.ID] = b
	c.lastStart[d.ID] = time.Now()
	c.mu.Unlock()

	resp := PackTabResponse{ID: d.ID, Label: d.Label}
	defer func() {
		b.resp = resp
		c.mu.Lock()
		delete(c.builds, d.ID)
		if resp.Error == "" {
			c.docs[d.ID] = packTabDoc{resp: resp, script: d.Script, mark: mark, builtAt: time.Now()}
		}
		c.mu.Unlock()
		close(b.done)
	}()
	// Own deadline (inside runPackScript), not the request's: the result is
	// shared with every reader waiting on it.
	if out, err := s.runPackScript(context.Background(), d.Script, packTabTimeout, packTabMaxBytes); err != nil {
		resp.Error = packTabScriptMetadataKey + " failed: " + err.Error()
	} else {
		resp.HTML = string(out)
	}
	return resp
}

// packTabLabelled stamps the current declaration's id and label on a kept
// document (a label edit shows without a rebuild).
func packTabLabelled(resp PackTabResponse, d packTabDecl) PackTabResponse {
	resp.ID, resp.Label = d.ID, d.Label
	return resp
}
