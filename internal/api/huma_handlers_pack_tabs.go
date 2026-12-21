package api

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"html"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/honki12345/plasma-city/internal/api/apierr"
	"github.com/honki12345/plasma-city/internal/citylayout"
	"github.com/honki12345/plasma-city/internal/formula"
)

// Pack tabs: a pack can hand the dashboard a whole screen of its own. A
// formula declares, in its [metadata], a script that prints one complete
// HTML document; the dashboard adds a header tab per declaration and shows
// the document in a sandboxed iframe. The supervisor never interprets the
// HTML — it only finds the declarations and runs the script on request.
// The contract is documented in docs/guides/workflow-rules-view.md.

// Formula-level [metadata] keys declaring a pack tab.
const (
	packTabScriptMetadataKey = "dashboard_tab"
	packTabLabelMetadataKey  = "dashboard_tab_label"
	packTabIDMetadataKey     = "dashboard_tab_id"
	// Where the dashboard puts the tab: empty (a header tab of its own) or
	// "progress" (a view inside the progress (runs) screen's view picker).
	packTabPlaceMetadataKey = "dashboard_tab_place"
	// The document's views, "id:label,id:label". The dashboard opens a view
	// as <document>#<id>&embed (&embed: the document hides its own picker).
	packTabViewsMetadataKey = "dashboard_tab_views"
)

// PackTabPlaceProgress puts a pack tab inside the progress screen.
const PackTabPlaceProgress = "progress"

// packTabTimeout bounds one render of a pack tab script.
const packTabTimeout = 10 * time.Second

// packTabMaxBytes caps the HTML document the API will relay.
const packTabMaxBytes = 2 << 20

// PackTabsInput is the Huma input for GET /v0/city/{cityName}/pack-tabs.
type PackTabsInput struct {
	CityScope
}

// PackTab is one dashboard tab a city formula declares.
type PackTab struct {
	ID      string        `json:"id" doc:"Tab id (dashboard_tab_id, default the formula name)."`
	Label   string        `json:"label" doc:"Tab label (dashboard_tab_label, default the id)."`
	Formula string        `json:"formula" doc:"Formula that declares the tab."`
	Script  string        `json:"script" doc:"Resolved script path; empty when the declared path does not resolve."`
	Place   string        `json:"place,omitempty" doc:"Where the dashboard shows the tab (dashboard_tab_place): empty for a header tab of its own, progress for a view inside the progress screen."`
	Views   []PackTabView `json:"views,omitempty" doc:"The document's views (dashboard_tab_views), opened as <document>#<id>&embed."`
}

// PackTabView is one view of a pack tab document.
type PackTabView struct {
	ID    string `json:"id" doc:"View id, the document URL fragment."`
	Label string `json:"label" doc:"View label (default the id)."`
}

// parsePackTabViews reads "id:label,id:label". Entries without an id are
// skipped, a missing label is the id, and a repeated id keeps the first.
func parsePackTabViews(raw string) []PackTabView {
	var out []PackTabView
	seen := map[string]bool{}
	for _, part := range strings.Split(raw, ",") {
		id, label, _ := strings.Cut(part, ":")
		id, label = strings.TrimSpace(id), strings.TrimSpace(label)
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		if label == "" {
			label = id
		}
		out = append(out, PackTabView{ID: id, Label: label})
	}
	return out
}

// PackTabsResponse is the body of GET /v0/city/{cityName}/pack-tabs.
type PackTabsResponse struct {
	Tabs []PackTab `json:"tabs"`
}

// PackTabInput is the Huma input for GET /v0/city/{cityName}/pack-tabs/{id}.
type PackTabInput struct {
	CityScope
	ID string `path:"id" doc:"Tab id from /pack-tabs."`
}

// PackTabResponse is the body of GET /v0/city/{cityName}/pack-tabs/{id}.
type PackTabResponse struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	HTML  string `json:"html" doc:"The HTML document the script printed; empty on error."`
	Error string `json:"error,omitempty" doc:"Why the document is missing (script not found, failed, timed out, too large)."`
}

// packTabDocumentCSP is the policy the pack document runs under. It is its
// own document (not srcdoc, which would inherit the dashboard's strict
// script-src and block the pack's inline scripts), so it gets its own policy:
// sandboxed to an opaque origin even when opened directly, inline scripts and
// styles allowed, nothing fetched from anywhere, framed only by the dashboard.
const packTabDocumentCSP = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; " +
	"style-src 'unsafe-inline'; img-src data:; font-src data:; frame-ancestors 'self'"

// PackTabDocumentOutput is the raw HTML of GET /pack-tabs/{id}/document.
type PackTabDocumentOutput struct {
	ContentType  string `header:"Content-Type"`
	CSP          string `header:"Content-Security-Policy"`
	CacheControl string `header:"Cache-Control"`
	NoSniff      string `header:"X-Content-Type-Options"`
	Body         []byte
}

// packTabDocumentOperation publishes the document route as text/html.
func packTabDocumentOperation(o *huma.Operation) {
	describes("The pack tab's HTML document itself (text/html), served with its own sandboxing " +
		"Content-Security-Policy for the dashboard's iframe. A script failure is a short HTML page with the reason.")(o)
	if o.Responses == nil {
		o.Responses = map[string]*huma.Response{}
	}
	o.Responses["200"] = &huma.Response{
		Description: "HTML document",
		Content: map[string]*huma.MediaType{
			"text/html": {Schema: &huma.Schema{Type: "string"}},
		},
	}
}

// packTabDecl is a pack tab with the raw declared script path.
type packTabDecl struct {
	PackTab
	raw string
}

func (s *Server) humaHandlePackTabs(_ context.Context, _ *PackTabsInput) (*struct {
	Body PackTabsResponse
}, error,
) {
	decls, err := s.packTabDecls()
	if err != nil {
		return nil, err
	}
	resp := PackTabsResponse{Tabs: make([]PackTab, 0, len(decls))}
	for _, d := range decls {
		resp.Tabs = append(resp.Tabs, d.PackTab)
	}
	return &struct {
		Body PackTabsResponse
	}{Body: resp}, nil
}

func (s *Server) humaHandlePackTab(ctx context.Context, input *PackTabInput) (*struct {
	Body PackTabResponse
}, error,
) {
	resp, err := s.renderPackTab(ctx, input.ID)
	if err != nil {
		return nil, err
	}
	return &struct {
		Body PackTabResponse
	}{Body: resp}, nil
}

// humaHandlePackTabDocument serves the pack document itself, for the
// dashboard's sandboxed iframe. A script failure is a small HTML page with
// the reason, so the frame always shows something.
func (s *Server) humaHandlePackTabDocument(ctx context.Context, input *PackTabInput) (*PackTabDocumentOutput, error) {
	resp, err := s.renderPackTab(ctx, input.ID)
	if err != nil {
		return nil, err
	}
	body := []byte(resp.HTML)
	if resp.Error != "" {
		body = []byte("<!doctype html><meta charset=\"utf-8\"><title>" + html.EscapeString(resp.Label) +
			"</title><body style=\"font-family:sans-serif;padding:16px\"><p>" +
			html.EscapeString(resp.Label) + " 화면을 만들지 못했습니다.</p><pre style=\"white-space:pre-wrap\">" +
			html.EscapeString(resp.Error) + "</pre></body>")
	}
	return &PackTabDocumentOutput{
		ContentType:  "text/html; charset=utf-8",
		CSP:          packTabDocumentCSP,
		CacheControl: "no-store",
		NoSniff:      "nosniff",
		Body:         body,
	}, nil
}

// renderPackTab runs the tab's script. Script problems land in Error; only
// an unknown id (or missing config) is an error return.
func (s *Server) renderPackTab(ctx context.Context, rawID string) (PackTabResponse, error) {
	decls, err := s.packTabDecls()
	if err != nil {
		return PackTabResponse{}, err
	}
	id := strings.TrimSpace(rawID)
	for _, d := range decls {
		if d.ID != id {
			continue
		}
		resp := PackTabResponse{ID: d.ID, Label: d.Label}
		if d.Script == "" {
			resp.Error = packTabScriptMetadataKey + " " + d.raw + ": not found in any formula layer"
		} else if out, err := s.runPackScript(ctx, d.Script, packTabTimeout, packTabMaxBytes); err != nil {
			resp.Error = packTabScriptMetadataKey + " failed: " + err.Error()
		} else {
			resp.HTML = string(out)
		}
		return resp, nil
	}
	return PackTabResponse{}, apierr.FormulaNotFound.Msg("pack tab " + id + " not found")
}

// packTabDecls lists every city formula that declares [metadata]
// dashboard_tab, sorted by label then id. Duplicate ids keep the first
// formula by name.
func (s *Server) packTabDecls() ([]packTabDecl, error) {
	cfg := s.state.Config()
	if cfg == nil {
		return nil, apierr.ServiceUnavailable.Msg("config is unavailable")
	}
	paths := cfg.FormulaLayers.City
	parser := formula.NewParser(paths...).SetSource(formula.SourceFromEnv())
	names := discoverFormulaNamesFromSource(parser.Source(), paths)
	sort.Strings(names)
	seen := map[string]bool{}
	var out []packTabDecl
	for _, name := range names {
		raw, err := parser.LoadByName(name)
		if err != nil {
			continue
		}
		f, err := parser.Resolve(raw)
		if err != nil {
			continue
		}
		script := metadataString(f.Metadata, packTabScriptMetadataKey)
		if script == "" {
			continue
		}
		id := metadataString(f.Metadata, packTabIDMetadataKey)
		if id == "" {
			id = f.Formula
		}
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		label := metadataString(f.Metadata, packTabLabelMetadataKey)
		if label == "" {
			label = id
		}
		out = append(out, packTabDecl{
			PackTab: PackTab{
				ID:      id,
				Label:   label,
				Formula: f.Formula,
				Script:  resolveRulesDescribePath(paths, f.Source, script),
				Place:   metadataString(f.Metadata, packTabPlaceMetadataKey),
				Views:   parsePackTabViews(metadataString(f.Metadata, packTabViewsMetadataKey)),
			},
			raw: script,
		})
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Label != out[j].Label {
			return out[i].Label < out[j].Label
		}
		return out[i].ID < out[j].ID
	})
	return out, nil
}

func metadataString(meta map[string]any, key string) string {
	v, ok := meta[key].(string)
	if !ok {
		return ""
	}
	return strings.TrimSpace(v)
}

// errPackScriptTooLarge reports output past the relay cap.
var errPackScriptTooLarge = errors.New("output exceeds the size limit")

// runPackScript runs a resolved pack script the way rules_describe runs:
// working directory the script's own, city runtime environment (PC_CITY
// etc.), no stdin, a timeout, and an output cap. Output past the cap is an
// error rather than a silent truncation.
func (s *Server) runPackScript(ctx context.Context, script string, timeout time.Duration, maxBytes int) ([]byte, error) {
	cctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd := exec.CommandContext(cctx, script)
	cmd.Dir = filepath.Dir(script)
	cmd.Env = append(os.Environ(), citylayout.CityRuntimeEnv(s.state.CityPath())...)
	cmd.WaitDelay = time.Second
	var stdout, stderr bytes.Buffer
	out := &limitedBuffer{buf: &stdout, max: maxBytes + 1}
	cmd.Stdout = out
	cmd.Stderr = &limitedBuffer{buf: &stderr, max: 4096}
	err := cmd.Run()
	if cctx.Err() == context.DeadlineExceeded {
		return nil, fmt.Errorf("timed out after %s", timeout)
	}
	if err != nil {
		msg := strings.TrimSpace(stderr.String())
		if msg == "" {
			msg = strings.TrimSpace(stdout.String())
		}
		if len(msg) > 300 {
			msg = msg[:300]
		}
		return nil, errors.New(err.Error() + ": " + msg)
	}
	if stdout.Len() > maxBytes {
		return nil, fmt.Errorf("%w (%d bytes)", errPackScriptTooLarge, maxBytes)
	}
	return stdout.Bytes(), nil
}
