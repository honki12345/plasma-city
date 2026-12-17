package dashboardbff

import (
	"crypto/rand"
	"encoding/hex"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode"
)

// Mail attachments: the dashboard's mail compose / reply lets the operator drop
// or paste screenshots. Mail itself carries only text, so the plane stores the
// file under the city root and the dashboard appends the file's absolute path
// to the mail body ("첨부: /…/.pc/mail-attachments/…"). Agents open the file by
// path; the dashboard renders the same path back as an inline image through
// GET .../mail-attachments/file, which only serves files from that folder.
//
//   POST /api/city/{cityName}/mail-attachments?name=<original file name>
//        body = raw file bytes (Content-Type image/*)
//        → {"path": "<abs path>", "name": "<stored name>", "url": "<GET url>"}
//   GET  /api/city/{cityName}/mail-attachments/file?name=<stored name>

const (
	mailAttachDir     = "mail-attachments"
	maxMailAttachment = 20 << 20
)

var mailAttachKinds = map[string]string{
	".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
	".gif": "image/gif", ".webp": "image/webp",
}

type mailAttachResponse struct {
	Path string `json:"path"`
	Name string `json:"name"`
	URL  string `json:"url"`
}

func (p *Plane) registerMailAttachments() {
	p.mux.HandleFunc("POST /api/city/{cityName}/mail-attachments", func(w http.ResponseWriter, r *http.Request) {
		city := r.PathValue("cityName")
		root, ok := p.resolveCityPath(city)
		if !ok {
			writeError(w, http.StatusNotFound, "unknown city")
			return
		}
		ext := strings.ToLower(filepath.Ext(r.URL.Query().Get("name")))
		if ext == "" {
			ext = extForContentType(r.Header.Get("Content-Type"))
		}
		if _, ok := mailAttachKinds[ext]; !ok {
			writeError(w, http.StatusUnsupportedMediaType, "only png, jpg, gif, webp images can be attached")
			return
		}
		body, err := io.ReadAll(io.LimitReader(r.Body, maxMailAttachment+1))
		if err != nil {
			writeError(w, http.StatusBadRequest, "could not read body")
			return
		}
		if len(body) == 0 {
			writeError(w, http.StatusBadRequest, "empty file")
			return
		}
		if len(body) > maxMailAttachment {
			writeError(w, http.StatusRequestEntityTooLarge, "attachment larger than 20MB")
			return
		}
		dir := filepath.Join(root, ".pc", mailAttachDir)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			writeError(w, http.StatusInternalServerError, "could not create attachment folder")
			return
		}
		name := storedAttachmentName(r.URL.Query().Get("name"), ext)
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, body, 0o644); err != nil {
			writeError(w, http.StatusInternalServerError, "could not save attachment")
			return
		}
		writeJSON(w, http.StatusOK, mailAttachResponse{
			Path: path,
			Name: name,
			URL:  "/api/city/" + url.PathEscape(city) + "/mail-attachments/file?name=" + url.QueryEscape(name),
		})
	})
	p.mux.HandleFunc("GET /api/city/{cityName}/mail-attachments/file", func(w http.ResponseWriter, r *http.Request) {
		root, ok := p.resolveCityPath(r.PathValue("cityName"))
		if !ok {
			writeError(w, http.StatusNotFound, "unknown city")
			return
		}
		name := r.URL.Query().Get("name")
		if name == "" || name != filepath.Base(name) || strings.HasPrefix(name, ".") {
			writeError(w, http.StatusBadRequest, "invalid attachment name")
			return
		}
		ct, ok := mailAttachKinds[strings.ToLower(filepath.Ext(name))]
		if !ok {
			writeError(w, http.StatusNotFound, "unknown attachment")
			return
		}
		dir := filepath.Join(root, ".pc", mailAttachDir)
		real, err := filepath.EvalSymlinks(filepath.Join(dir, name))
		if err != nil {
			writeError(w, http.StatusNotFound, "unknown attachment")
			return
		}
		realDir, err := filepath.EvalSymlinks(dir)
		if err != nil || filepath.Dir(real) != realDir {
			writeError(w, http.StatusNotFound, "unknown attachment")
			return
		}
		f, err := os.Open(real)
		if err != nil {
			writeError(w, http.StatusNotFound, "unknown attachment")
			return
		}
		defer f.Close() //nolint:errcheck
		st, err := f.Stat()
		if err != nil || !st.Mode().IsRegular() {
			writeError(w, http.StatusNotFound, "unknown attachment")
			return
		}
		h := w.Header()
		h.Set("Content-Type", ct)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Content-Security-Policy", "default-src 'none'; sandbox")
		h.Set("Cache-Control", "private, max-age=3600")
		http.ServeContent(w, r, "", st.ModTime(), f)
	})
}

func extForContentType(ct string) string {
	ct = strings.ToLower(strings.TrimSpace(strings.SplitN(ct, ";", 2)[0]))
	for ext, t := range mailAttachKinds {
		if t == ct && ext != ".jpeg" {
			return ext
		}
	}
	return ""
}

// storedAttachmentName is "<YYYYMMDD-HHMMSS>-<random>-<safe original stem><ext>":
// unique, sortable, and free of path separators or shell-hostile characters.
func storedAttachmentName(original, ext string) string {
	stem := strings.TrimSuffix(filepath.Base(original), filepath.Ext(original))
	var b strings.Builder
	for _, r := range stem {
		switch {
		case r == '-' || r == '_':
			b.WriteRune(r)
		case unicode.IsLetter(r) || unicode.IsDigit(r):
			b.WriteRune(r)
		default:
			b.WriteRune('_')
		}
		if b.Len() >= 48 {
			break
		}
	}
	safe := strings.Trim(b.String(), "_")
	if safe == "" || safe == "." {
		safe = "image"
	}
	var rnd [4]byte
	_, _ = rand.Read(rnd[:])
	return time.Now().Format("20060102-150405") + "-" + hex.EncodeToString(rnd[:]) + "-" + safe + ext
}
