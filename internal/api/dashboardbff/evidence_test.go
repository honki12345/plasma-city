package dashboardbff

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func writeEvidenceFile(t *testing.T, path, body string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestEvidenceListsCardFolderAndValuesAndServesFiles(t *testing.T) {
	city := t.TempDir()
	outside := t.TempDir()
	writeEvidenceFile(t, filepath.Join(city, ".pc", "cards", "ci-root", "report.md"), "# 검증 보고\n전체통과")
	writeEvidenceFile(t, filepath.Join(city, ".pc", "cards", "ci-root", "before.png"), "PNG")
	writeEvidenceFile(t, filepath.Join(city, ".pc", "cards", "ci-root", "notes.bin"), "skip")
	writeEvidenceFile(t, filepath.Join(city, "shots", "after.png"), "PNG2")
	writeEvidenceFile(t, filepath.Join(outside, "secret.png"), "nope")

	beadsByID := map[string]evidenceBead{
		"ci-gate": {ID: "ci-gate", Metadata: map[string]string{"pc.root_bead_id": "ci-root"}},
		"ci-root": {ID: "ci-root", Metadata: map[string]string{
			"evidence.after":  "shots/after.png",
			"evidence.escape": filepath.Join(outside, "secret.png"),
		}},
	}
	p := New(Deps{Resolver: mapResolver{"c": city}})
	p.readEvidenceBead = func(_ context.Context, _, id string) (evidenceBead, error) { return beadsByID[id], nil }

	rec := httptest.NewRecorder()
	p.Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/city/c/bead/ci-gate/evidence", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d body %s", rec.Code, rec.Body.String())
	}
	var resp evidenceResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	byName := map[string]evidenceItem{}
	for _, it := range resp.Items {
		byName[it.Name] = it
	}
	if len(resp.Items) != 3 {
		t.Fatalf("items = %+v, want report.md, before.png, evidence.after", resp.Items)
	}
	if r := byName["report.md"]; r.Kind != "report" || r.Text == "" || r.Bead != "ci-root" {
		t.Fatalf("report item = %+v", r)
	}
	if a := byName["evidence.after"]; a.Kind != "image" || a.Source != "card-value" {
		t.Fatalf("after item = %+v", a)
	}
	if _, leaked := byName["evidence.escape"]; leaked {
		t.Fatal("a path outside the city root was listed")
	}

	file := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, byName["before.png"].URL, nil)
	req.Header.Set("Range", "bytes=1-2")
	p.Handler().ServeHTTP(file, req)
	if file.Code != http.StatusPartialContent || file.Body.String() != "NG" {
		t.Fatalf("range read = %d %q", file.Code, file.Body.String())
	}
	if ct := file.Header().Get("Content-Type"); ct != "image/png" {
		t.Fatalf("content-type = %q", ct)
	}

	bad := httptest.NewRecorder()
	p.Handler().ServeHTTP(bad, httptest.NewRequest(http.MethodGet, "/api/city/c/bead/ci-gate/evidence/file?item=../../etc/passwd", nil))
	if bad.Code != http.StatusNotFound {
		t.Fatalf("unknown item status = %d, want 404", bad.Code)
	}
}

func TestEvidenceRejectsBadBeadID(t *testing.T) {
	p := New(Deps{Resolver: mapResolver{"c": t.TempDir()}})
	rec := httptest.NewRecorder()
	p.Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/city/c/bead/a..b/evidence", nil))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400", rec.Code)
	}
}
