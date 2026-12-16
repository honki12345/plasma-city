package core

import (
	"io/fs"
	"path"
	"testing"

	"github.com/honki12345/plasma-city/internal/brandcheck"
)

// TestCorePackHasNoUpstreamName scans the prompts, skills, templates and
// scripts that the core pack writes into every city for a leftover
// Gas City / Gas Town spelling. Provider overlay plugins keep their
// upstream export identifiers, which no one reads, so overlay code files
// are skipped. The allow list lives in internal/brandcheck.
func TestCorePackHasNoUpstreamName(t *testing.T) {
	err := fs.WalkDir(PackFS, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		switch path.Ext(p) {
		case ".md", ".toml", ".sh", ".tmpl", ".txt":
		default:
			return nil
		}
		data, err := fs.ReadFile(PackFS, p)
		if err != nil {
			return err
		}
		for _, hit := range brandcheck.Find(string(data)) {
			t.Errorf("%s: upstream name %q: …%s…", p, hit.Match, hit.Context)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}
