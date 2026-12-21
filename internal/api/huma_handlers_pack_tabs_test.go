package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func packTabFormula(name, meta string) string {
	return `
formula = "` + name + `"
description = "pack tab test"

[requires]
formula_compiler = ">=2.0.0"

[metadata]
` + meta + `

[[steps]]
id = "work"
title = "Work"
`
}

// writePackTabPack lays out a pack with formulas/ and assets/ui/ and returns
// the formulas directory. scripts maps an assets/ui file name to its body.
func writePackTabPack(t *testing.T, formulas map[string]string, scripts map[string]string) string {
	t.Helper()
	pack := t.TempDir()
	fdir := filepath.Join(pack, "formulas")
	udir := filepath.Join(pack, "assets", "ui")
	for _, d := range []string{fdir, udir} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	for name, body := range formulas {
		writeTestFormula(t, fdir, name, body)
	}
	for name, body := range scripts {
		if err := os.WriteFile(filepath.Join(udir, name), []byte(body), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	return fdir
}

func getPackTabsJSON(t *testing.T, state *fakeState, tail string, out any) int {
	t.Helper()
	h := newTestCityHandler(t, state)
	req := httptest.NewRequest(http.MethodGet, cityURL(state, tail), nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code == http.StatusOK && out != nil {
		if err := json.NewDecoder(rec.Body).Decode(out); err != nil {
			t.Fatalf("decode %s: %v", tail, err)
		}
	}
	return rec.Code
}

func TestPackTabsListsFormulaDeclaredTabs(t *testing.T) {
	state := newFakeState(t)
	state.cfg.FormulaLayers.City = []string{writePackTabPack(t,
		map[string]string{
			"card-flow": packTabFormula("card-flow", `dashboard_tab = "../assets/ui/ruleboard.sh"
dashboard_tab_label = "업무 진행 규칙"
dashboard_tab_id = "routing-rules"`),
			"plain": packTabFormula("plain", `other = "x"`),
			"bare":  packTabFormula("bare", `dashboard_tab = "../assets/ui/missing.sh"`),
			"second": packTabFormula("second", `dashboard_tab = "../assets/ui/ruleboard.sh"
dashboard_tab_id = "routing-rules"`),
		},
		map[string]string{"ruleboard.sh": "#!/bin/sh\necho '<!doctype html><p>hi</p>'\n"},
	)}

	var resp PackTabsResponse
	if code := getPackTabsJSON(t, state, "/pack-tabs", &resp); code != http.StatusOK {
		t.Fatalf("status = %d", code)
	}
	if len(resp.Tabs) != 2 {
		t.Fatalf("tabs = %+v, want routing-rules and bare (duplicate id dropped, plain skipped)", resp.Tabs)
	}
	byID := map[string]PackTab{}
	for _, tab := range resp.Tabs {
		byID[tab.ID] = tab
	}
	rr := byID["routing-rules"]
	if rr.Label != "업무 진행 규칙" || rr.Formula != "card-flow" || !strings.HasSuffix(rr.Script, filepath.Join("assets", "ui", "ruleboard.sh")) {
		t.Fatalf("routing-rules = %+v", rr)
	}
	bare := byID["bare"]
	if bare.Label != "bare" || bare.Formula != "bare" || bare.Script != "" {
		t.Fatalf("bare = %+v, want id/label defaulting to the formula name and no resolved script", bare)
	}
}

func TestPackTabsEmptyWhenNoFormulaDeclares(t *testing.T) {
	state := newFakeState(t)
	state.cfg.FormulaLayers.City = []string{writePackTabPack(t,
		map[string]string{"plain": packTabFormula("plain", `other = "x"`)}, nil)}
	var resp PackTabsResponse
	if code := getPackTabsJSON(t, state, "/pack-tabs", &resp); code != http.StatusOK {
		t.Fatalf("status = %d", code)
	}
	if resp.Tabs == nil || len(resp.Tabs) != 0 {
		t.Fatalf("tabs = %#v, want an empty (non-null) list", resp.Tabs)
	}
}

func TestPackTabRendersScriptHTMLWithCityEnv(t *testing.T) {
	state := newFakeState(t)
	state.cfg.FormulaLayers.City = []string{writePackTabPack(t,
		map[string]string{"card-flow": packTabFormula("card-flow", `dashboard_tab = "../assets/ui/ruleboard.sh"
dashboard_tab_label = "Rules"
dashboard_tab_id = "routing-rules"`)},
		map[string]string{"ruleboard.sh": "#!/bin/sh\nread -r line && echo stdin-not-empty\nprintf '<!doctype html><title>%s</title><p>%s</p>' \"$PC_CITY\" \"$(basename \"$PWD\")\"\n"},
	)}
	var resp PackTabResponse
	if code := getPackTabsJSON(t, state, "/pack-tabs/routing-rules", &resp); code != http.StatusOK {
		t.Fatalf("status = %d", code)
	}
	if resp.Error != "" || resp.ID != "routing-rules" || resp.Label != "Rules" {
		t.Fatalf("resp = %+v", resp)
	}
	if strings.Contains(resp.HTML, "stdin-not-empty") {
		t.Fatalf("script saw stdin: %q", resp.HTML)
	}
	if !strings.HasPrefix(resp.HTML, "<!doctype html>") || !strings.Contains(resp.HTML, "<p>ui</p>") {
		t.Fatalf("html = %q, want the document run from the script's own directory", resp.HTML)
	}
	if strings.Contains(resp.HTML, "<title></title>") {
		t.Fatalf("html = %q, want PC_CITY set", resp.HTML)
	}
}

func TestPackTabReportsFailuresAs200WithError(t *testing.T) {
	state := newFakeState(t)
	state.cfg.FormulaLayers.City = []string{writePackTabPack(t,
		map[string]string{
			"fails":   packTabFormula("fails", `dashboard_tab = "../assets/ui/fail.sh"`),
			"missing": packTabFormula("missing", `dashboard_tab = "../assets/ui/nope.sh"`),
			"huge":    packTabFormula("huge", `dashboard_tab = "../assets/ui/huge.sh"`),
		},
		map[string]string{
			"fail.sh": "#!/bin/sh\necho 'rule file unreadable' >&2\nexit 4\n",
			// 2 MiB + 1 byte: one past the cap.
			"huge.sh": "#!/bin/sh\nhead -c 2097153 /dev/zero | tr '\\0' 'x'\n",
		},
	)}
	for id, want := range map[string]string{
		"fails":   "rule file unreadable",
		"missing": "not found",
		"huge":    "size limit",
	} {
		var resp PackTabResponse
		if code := getPackTabsJSON(t, state, "/pack-tabs/"+id, &resp); code != http.StatusOK {
			t.Fatalf("%s: status = %d, want 200", id, code)
		}
		if resp.HTML != "" || !strings.Contains(resp.Error, want) {
			t.Fatalf("%s: resp error=%q html=%d bytes, want error containing %q", id, resp.Error, len(resp.HTML), want)
		}
	}
}

func TestPackTabDocumentServesHTMLUnderItsOwnSandboxPolicy(t *testing.T) {
	state := newFakeState(t)
	state.cfg.FormulaLayers.City = []string{writePackTabPack(t,
		map[string]string{
			"card-flow": packTabFormula("card-flow", `dashboard_tab = "../assets/ui/ruleboard.sh"
dashboard_tab_id = "routing-rules"`),
			"fails": packTabFormula("fails", `dashboard_tab = "../assets/ui/fail.sh"
dashboard_tab_label = "<b>x</b>"`),
		},
		map[string]string{
			"ruleboard.sh": "#!/bin/sh\necho '<!doctype html><script>1</script>'\n",
			"fail.sh":      "#!/bin/sh\necho '<oops>' >&2\nexit 2\n",
		},
	)}
	h := newTestCityHandler(t, state)
	get := func(tail string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, cityURL(state, tail), nil)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	rec := get("/pack-tabs/routing-rules/document")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", rec.Code, rec.Body.String())
	}
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/html") {
		t.Fatalf("content-type = %q", ct)
	}
	csp := rec.Header().Get("Content-Security-Policy")
	for _, want := range []string{"sandbox allow-scripts", "script-src 'unsafe-inline'", "default-src 'none'", "frame-ancestors 'self'"} {
		if !strings.Contains(csp, want) {
			t.Fatalf("csp = %q, want %q", csp, want)
		}
	}
	if strings.Contains(csp, "allow-same-origin") {
		t.Fatalf("csp = %q grants same-origin", csp)
	}
	if got := strings.TrimSpace(rec.Body.String()); got != "<!doctype html><script>1</script>" {
		t.Fatalf("body = %q, want the script output verbatim", got)
	}

	rec = get("/pack-tabs/fails/document")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "&lt;oops&gt;") ||
		strings.Contains(rec.Body.String(), "<b>x</b>") {
		t.Fatalf("failure page = %d %q, want 200 with the escaped reason", rec.Code, rec.Body.String())
	}

	if rec := get("/pack-tabs/nope/document"); rec.Code != http.StatusNotFound {
		t.Fatalf("unknown id status = %d, want 404", rec.Code)
	}
}

func TestPackTabUnknownIDIs404(t *testing.T) {
	state := newFakeState(t)
	state.cfg.FormulaLayers.City = []string{writePackTabPack(t,
		map[string]string{"plain": packTabFormula("plain", `other = "x"`)}, nil)}
	if code := getPackTabsJSON(t, state, "/pack-tabs/nope", nil); code != http.StatusNotFound {
		t.Fatalf("status = %d, want 404", code)
	}
}

func TestPackTabsCarriesPlaceAndViews(t *testing.T) {
	state := newFakeState(t)
	state.cfg.FormulaLayers.City = []string{writePackTabPack(t,
		map[string]string{
			"card-flow": packTabFormula("card-flow", `dashboard_tab = "../assets/ui/ruleboard.sh"
dashboard_tab_label = "규칙 지도"
dashboard_tab_id = "routing-rules"
dashboard_tab_place = "progress"
dashboard_tab_views = "map:규칙 지도, table:판정 표,agents,,map:다시,:빈 id"`),
			"old": packTabFormula("old", `dashboard_tab = "../assets/ui/ruleboard.sh"`),
		},
		map[string]string{"ruleboard.sh": "#!/bin/sh\necho '<!doctype html><p>hi</p>'\n"},
	)}

	var resp PackTabsResponse
	if code := getPackTabsJSON(t, state, "/pack-tabs", &resp); code != http.StatusOK {
		t.Fatalf("status = %d", code)
	}
	byID := map[string]PackTab{}
	for _, tab := range resp.Tabs {
		byID[tab.ID] = tab
	}
	rr := byID["routing-rules"]
	if rr.Place != PackTabPlaceProgress {
		t.Fatalf("place = %q, want progress", rr.Place)
	}
	want := []PackTabView{{"map", "규칙 지도"}, {"table", "판정 표"}, {"agents", "agents"}}
	if len(rr.Views) != len(want) {
		t.Fatalf("views = %+v, want %+v", rr.Views, want)
	}
	for i := range want {
		if rr.Views[i] != want[i] {
			t.Fatalf("views = %+v, want %+v", rr.Views, want)
		}
	}
	old := byID["old"]
	if old.Place != "" || old.Views != nil {
		t.Fatalf("old = %+v, want no place and no views (a header tab as before)", old)
	}

	// An old pack's tab carries neither key on the wire.
	state2 := newFakeState(t)
	state2.cfg.FormulaLayers.City = state.cfg.FormulaLayers.City
	var raw struct {
		Tabs []map[string]any `json:"tabs"`
	}
	getPackTabsJSON(t, state2, "/pack-tabs", &raw)
	for _, tab := range raw.Tabs {
		if tab["id"] != "old" {
			continue
		}
		if _, ok := tab["place"]; ok {
			t.Fatalf("old tab has place on the wire: %v", tab)
		}
		if _, ok := tab["views"]; ok {
			t.Fatalf("old tab has views on the wire: %v", tab)
		}
	}
}
