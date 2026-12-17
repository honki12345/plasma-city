package dashboardbff

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func postAttachment(p *Plane, name, ct, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/api/city/c/mail-attachments?name="+url.QueryEscape(name), strings.NewReader(body))
	req.Header.Set("Content-Type", ct)
	req.Header.Set("X-GC-Request", "dashboard")
	rec := httptest.NewRecorder()
	p.Handler().ServeHTTP(rec, req)
	return rec
}

func TestMailAttachmentSavesUnderCityAndServesBack(t *testing.T) {
	city := t.TempDir()
	p := New(Deps{Resolver: mapResolver{"c": city}})

	rec := postAttachment(p, "화면 캡처 1.png", "image/png", "PNGDATA")
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d body %s", rec.Code, rec.Body.String())
	}
	var resp mailAttachResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	wantDir := filepath.Join(city, ".pc", "mail-attachments")
	if filepath.Dir(resp.Path) != wantDir {
		t.Fatalf("path %q not under %q", resp.Path, wantDir)
	}
	if strings.ContainsAny(resp.Name, "/ ") || !strings.HasSuffix(resp.Name, ".png") {
		t.Fatalf("stored name %q", resp.Name)
	}
	if got, _ := os.ReadFile(resp.Path); string(got) != "PNGDATA" {
		t.Fatalf("saved bytes %q", got)
	}

	get := httptest.NewRecorder()
	p.Handler().ServeHTTP(get, httptest.NewRequest(http.MethodGet, resp.URL, nil))
	if get.Code != http.StatusOK || get.Body.String() != "PNGDATA" || get.Header().Get("Content-Type") != "image/png" {
		t.Fatalf("serve = %d %q %q", get.Code, get.Body.String(), get.Header().Get("Content-Type"))
	}
}

func TestMailAttachmentRejectsNonImagesAndEscapes(t *testing.T) {
	city := t.TempDir()
	p := New(Deps{Resolver: mapResolver{"c": city}})

	if rec := postAttachment(p, "run.sh", "text/x-sh", "echo hi"); rec.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("non-image status = %d", rec.Code)
	}
	if rec := postAttachment(p, "a.png", "image/png", ""); rec.Code != http.StatusBadRequest {
		t.Fatalf("empty status = %d", rec.Code)
	}
	writeEvidenceFile(t, filepath.Join(city, "secret.png"), "nope")
	for _, q := range []string{"../secret.png", "..%2Fsecret.png", ".hidden.png", ""} {
		rec := httptest.NewRecorder()
		p.Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/city/c/mail-attachments/file?name="+q, nil))
		if rec.Code == http.StatusOK {
			t.Fatalf("name %q was served", q)
		}
	}
}

func TestMailAttachmentNeedsDashboardHeader(t *testing.T) {
	p := New(Deps{Resolver: mapResolver{"c": t.TempDir()}})
	req := httptest.NewRequest(http.MethodPost, "/api/city/c/mail-attachments?name=a.png", strings.NewReader("x"))
	rec := httptest.NewRecorder()
	p.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("status without X-GC-Request = %d, want 403", rec.Code)
	}
}
