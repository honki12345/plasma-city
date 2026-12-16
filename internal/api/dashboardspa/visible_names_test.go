package dashboardspa

import (
	"io/fs"
	"strings"
	"testing"

	"github.com/honki12345/plasma-city/internal/brandcheck"
)

// TestBuiltDashboardHasNoUpstreamName scans the embedded bundle (what the
// supervisor serves) for a leftover Gas City / Gas Town spelling. The
// rebrand script skips dist/, so this catches a page or title that was
// rebuilt from a source file the script missed. The allow list lives in
// internal/brandcheck.
func TestBuiltDashboardHasNoUpstreamName(t *testing.T) {
	scanned := 0
	err := fs.WalkDir(distFS, "dist", func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		if !strings.HasSuffix(path, ".html") && !strings.HasSuffix(path, ".js") && !strings.HasSuffix(path, ".svg") {
			return nil
		}
		data, err := fs.ReadFile(distFS, path)
		if err != nil {
			return err
		}
		scanned++
		for _, hit := range brandcheck.Find(string(data)) {
			t.Errorf("%s: upstream name %q: …%s…", path, hit.Match, hit.Context)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if scanned == 0 {
		t.Fatal("no dashboard files scanned; dist/ embed is empty")
	}
}
