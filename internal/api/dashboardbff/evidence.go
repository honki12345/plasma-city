package dashboardbff

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/honki12345/plasma-city/internal/beadmeta"
)

// Card evidence: the verifier's report, before/after screenshots and the
// interaction video a human reads before deciding a gate. Two sources, both
// resolved server-side from the bead (never from a client-supplied path):
//
//   - the card folder  <city>/.pc/cards/<bead-id>/  (every regular file)
//   - card values      metadata keys "evidence.<name>" whose value is a file
//     or folder path (absolute, or relative to the card's work_dir / city).
//
// When the bead carries pc.root_bead_id the root card's folder and values are
// included too, so a gate or step shows the evidence filed on its card.
//
// Only files inside the city root, the card's work_dir, or
// RunCwdAllowedRoots are served, symlinks resolved, and only media/report
// extensions. Reports are returned inline as text; media are streamed from
// /evidence/file with Range support so <video> can seek.

const (
	evidenceMetaPrefix = "evidence."
	evidenceCardsDir   = "cards"
	maxEvidenceItems   = 40
	maxInlineReport    = 64 << 10
	evidenceReadBudget = 10 * time.Second
)

var evidenceKinds = map[string]string{
	".png": "image", ".jpg": "image", ".jpeg": "image", ".gif": "image", ".webp": "image",
	".mp4": "video", ".webm": "video", ".mov": "video", ".m4v": "video",
	".md": "report", ".txt": "report", ".log": "report", ".json": "report",
}

var evidenceContentTypes = map[string]string{
	".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
	".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".m4v": "video/mp4",
	".md": "text/plain; charset=utf-8", ".txt": "text/plain; charset=utf-8",
	".log": "text/plain; charset=utf-8", ".json": "text/plain; charset=utf-8",
}

// evidenceBead is the slice of the supervisor Bead the resolver needs.
type evidenceBead struct {
	ID       string            `json:"id"`
	Metadata map[string]string `json:"metadata"`
}

// evidenceItem is one wire entry. Must match decodeEvidence in
// frontend/src/api/client.ts.
type evidenceItem struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Kind   string `json:"kind"`
	Source string `json:"source"`
	Bead   string `json:"bead"`
	Size   int64  `json:"size"`
	URL    string `json:"url"`
	Text   string `json:"text,omitempty"`
	Cut    bool   `json:"truncated,omitempty"`
}

type evidenceResponse struct {
	Bead  string         `json:"bead"`
	Items []evidenceItem `json:"items"`
}

type resolvedEvidence struct {
	item evidenceItem
	path string
}

func (p *Plane) registerEvidence() {
	p.mux.HandleFunc("GET /api/city/{cityName}/bead/{id}/evidence", func(w http.ResponseWriter, r *http.Request) {
		items, status, msg := p.resolveEvidence(r.Context(), r.PathValue("cityName"), r.PathValue("id"))
		if status != http.StatusOK {
			writeError(w, status, msg)
			return
		}
		out := evidenceResponse{Bead: r.PathValue("id"), Items: make([]evidenceItem, 0, len(items))}
		for _, it := range items {
			if it.item.Kind == "report" {
				it.item.Text, it.item.Cut = readReport(it.path)
			}
			out.Items = append(out.Items, it.item)
		}
		writeJSON(w, http.StatusOK, out)
	})
	p.mux.HandleFunc("GET /api/city/{cityName}/bead/{id}/evidence/file", func(w http.ResponseWriter, r *http.Request) {
		want := r.URL.Query().Get("item")
		items, status, msg := p.resolveEvidence(r.Context(), r.PathValue("cityName"), r.PathValue("id"))
		if status != http.StatusOK {
			writeError(w, status, msg)
			return
		}
		for _, it := range items {
			if it.item.ID != want {
				continue
			}
			f, err := os.Open(it.path)
			if err != nil {
				writeError(w, http.StatusNotFound, "evidence file unreadable")
				return
			}
			defer f.Close() //nolint:errcheck
			st, err := f.Stat()
			if err != nil {
				writeError(w, http.StatusNotFound, "evidence file unreadable")
				return
			}
			h := w.Header()
			h.Set("Content-Type", evidenceContentTypes[strings.ToLower(filepath.Ext(it.path))])
			h.Set("X-Content-Type-Options", "nosniff")
			h.Set("Content-Security-Policy", "default-src 'none'; sandbox")
			h.Set("Cache-Control", "private, max-age=60")
			http.ServeContent(w, r, "", st.ModTime(), f)
			return
		}
		writeError(w, http.StatusNotFound, "unknown evidence item")
	})
}

// resolveEvidence returns the bead's evidence files (and its root card's).
func (p *Plane) resolveEvidence(ctx context.Context, city, id string) ([]resolvedEvidence, int, string) {
	root, ok := p.resolveCityPath(city)
	if !ok {
		return nil, http.StatusNotFound, "unknown city"
	}
	if !validEvidenceBeadID(id) {
		return nil, http.StatusBadRequest, "invalid bead id"
	}
	ctx, cancel := context.WithTimeout(ctx, evidenceReadBudget)
	defer cancel()
	bead, err := p.evidenceBeadReader()(ctx, city, id)
	if err != nil {
		return nil, http.StatusBadGateway, "bead read failed: " + err.Error()
	}
	beadsToScan := []evidenceBead{bead}
	if rootID := strings.TrimSpace(bead.Metadata[beadmeta.RootBeadIDMetadataKey]); rootID != "" && rootID != id && validEvidenceBeadID(rootID) {
		if rb, err := p.evidenceBeadReader()(ctx, city, rootID); err == nil {
			beadsToScan = append(beadsToScan, rb)
		}
	}

	var out []resolvedEvidence
	seen := map[string]bool{}
	add := func(b evidenceBead, source, idPrefix, name, path string) {
		if len(out) >= maxEvidenceItems {
			return
		}
		ext := strings.ToLower(filepath.Ext(path))
		kind, ok := evidenceKinds[ext]
		if !ok {
			return
		}
		real, ok := p.allowedEvidencePath(root, b, path)
		if !ok || seen[real] {
			return
		}
		st, err := os.Stat(real)
		if err != nil || !st.Mode().IsRegular() {
			return
		}
		seen[real] = true
		itemID := b.ID + ":" + idPrefix + name
		out = append(out, resolvedEvidence{path: real, item: evidenceItem{
			ID: itemID, Name: name, Kind: kind, Source: source, Bead: b.ID, Size: st.Size(),
			URL: "/api/city/" + url.PathEscape(city) + "/bead/" + url.PathEscape(id) + "/evidence/file?item=" + url.QueryEscape(itemID),
		}})
	}
	addDir := func(b evidenceBead, source, idPrefix, dir string) {
		entries, err := os.ReadDir(dir)
		if err != nil {
			return
		}
		names := make([]string, 0, len(entries))
		for _, e := range entries {
			if e.Type().IsRegular() && !strings.HasPrefix(e.Name(), ".") {
				names = append(names, e.Name())
			}
		}
		sort.Strings(names)
		for _, n := range names {
			add(b, source, idPrefix, n, filepath.Join(dir, n))
		}
	}

	for _, b := range beadsToScan {
		addDir(b, "card-folder", "dir/", filepath.Join(root, ".pc", evidenceCardsDir, b.ID))
		keys := make([]string, 0)
		for k := range b.Metadata {
			if strings.HasPrefix(k, evidenceMetaPrefix) {
				keys = append(keys, k)
			}
		}
		sort.Strings(keys)
		for _, k := range keys {
			v := strings.TrimSpace(b.Metadata[k])
			if v == "" {
				continue
			}
			path := v
			if !filepath.IsAbs(path) {
				base := root
				if wd := strings.TrimSpace(b.Metadata["work_dir"]); filepath.IsAbs(wd) {
					base = wd
				}
				path = filepath.Join(base, path)
			}
			if st, err := os.Stat(path); err == nil && st.IsDir() {
				if _, ok := p.allowedEvidencePath(root, b, path); ok {
					addDir(b, "card-value", "meta/"+k+"/", path)
				}
				continue
			}
			add(b, "card-value", "meta/", k, path)
		}
	}
	if out == nil {
		out = []resolvedEvidence{}
	}
	return out, http.StatusOK, ""
}

// allowedEvidencePath resolves symlinks and admits the path only under the
// city root, the bead's work_dir, or a configured RunCwdAllowedRoots entry.
func (p *Plane) allowedEvidencePath(cityRoot string, b evidenceBead, path string) (string, bool) {
	if !isValidHostPath(filepath.Clean(path)) {
		return "", false
	}
	real, err := filepath.EvalSymlinks(path)
	if err != nil {
		return "", false
	}
	roots := []string{cityRoot}
	if wd := strings.TrimSpace(b.Metadata["work_dir"]); filepath.IsAbs(wd) {
		roots = append(roots, wd)
	}
	roots = append(roots, p.deps.RunCwdAllowedRoots...)
	for _, r := range roots {
		rr, err := filepath.EvalSymlinks(r)
		if err != nil {
			continue
		}
		if real == rr || strings.HasPrefix(real, rr+string(filepath.Separator)) {
			return real, true
		}
	}
	return "", false
}

func readReport(path string) (string, bool) {
	f, err := os.Open(path)
	if err != nil {
		return "", false
	}
	defer f.Close() //nolint:errcheck
	buf, err := io.ReadAll(io.LimitReader(f, maxInlineReport+1))
	if err != nil {
		return "", false
	}
	cut := len(buf) > maxInlineReport
	if cut {
		buf = buf[:maxInlineReport]
	}
	for !utf8.Valid(buf) && len(buf) > 0 {
		buf = buf[:len(buf)-1]
	}
	return sanitizeTerminalOutput(string(buf)), cut
}

func validEvidenceBeadID(id string) bool {
	if id == "" || len(id) > 128 {
		return false
	}
	for _, r := range id {
		if !(r == '-' || r == '.' || r == '_' || (r >= '0' && r <= '9') || (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z')) {
			return false
		}
	}
	return !strings.Contains(id, "..")
}

func (p *Plane) evidenceBeadReader() func(context.Context, string, string) (evidenceBead, error) {
	if p.readEvidenceBead != nil {
		return p.readEvidenceBead
	}
	return p.readBeadLoopback
}

// readBeadLoopback reads GET {base}/v0/city/{city}/bead/{id} over the
// supervisor's trusted self-read transport.
func (p *Plane) readBeadLoopback(ctx context.Context, city, id string) (evidenceBead, error) {
	base := strings.TrimRight(p.deps.SupervisorBaseURL, "/")
	if base == "" {
		return evidenceBead{}, fmt.Errorf("supervisor base URL not configured")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet,
		base+"/v0/city/"+url.PathEscape(city)+"/bead/"+url.PathEscape(id), nil)
	if err != nil {
		return evidenceBead{}, err
	}
	req.Header.Set("Accept", "application/json")
	resp, err := (&http.Client{Timeout: evidenceReadBudget, Transport: p.deps.SelfReadTransport}).Do(req)
	if err != nil {
		return evidenceBead{}, err
	}
	defer resp.Body.Close() //nolint:errcheck
	if resp.StatusCode != http.StatusOK {
		return evidenceBead{}, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	var b evidenceBead
	if err := json.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(&b); err != nil {
		return evidenceBead{}, err
	}
	return b, nil
}
