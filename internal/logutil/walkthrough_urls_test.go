package logutil

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

var expectedWalkthroughURLs = map[string]string{
	"bd_op_init_timeout":   "https://github.com/honki12345/plasma-city/blob/plasma-main/docs/troubleshooting/pc-start-walkthrough.mdx#bd-op-init-timeout",
	"pack_schema_mismatch": "https://github.com/honki12345/plasma-city/blob/plasma-main/docs/troubleshooting/pc-start-walkthrough.mdx#pack-schema-mismatch",
	"duplicate_name_v1v2":  "https://github.com/honki12345/plasma-city/blob/plasma-main/docs/troubleshooting/pc-start-walkthrough.mdx#duplicate-name",
	"duplicate_name_other": "https://github.com/honki12345/plasma-city/blob/plasma-main/docs/troubleshooting/pc-start-walkthrough.mdx#duplicate-name",
	"unknown_field":        "https://github.com/honki12345/plasma-city/blob/plasma-main/docs/troubleshooting/pc-start-walkthrough.mdx#unknown-field-agent-pool",
	"rig_path_required":    "https://github.com/honki12345/plasma-city/blob/plasma-main/docs/troubleshooting/pc-start-walkthrough.mdx#rig-path-required",
	"template_not_found":   "https://github.com/honki12345/plasma-city/blob/plasma-main/docs/troubleshooting/pc-start-walkthrough.mdx#template-not-found",
	"duplicate_identity":   "https://github.com/honki12345/plasma-city/blob/plasma-main/docs/troubleshooting/pc-start-walkthrough.mdx#duplicate-identity",
}

func TestWalkthroughURLsMatchContract(t *testing.T) {
	if got, want := len(WalkthroughURL), len(expectedWalkthroughURLs); got != want {
		t.Fatalf("WalkthroughURL has %d entries, want %d", got, want)
	}
	for key, want := range expectedWalkthroughURLs {
		if got := WalkthroughURL[key]; got != want {
			t.Fatalf("WalkthroughURL[%q] = %q, want %q", key, got, want)
		}
	}
}

func TestWalkthroughURLStringsStayInContractFile(t *testing.T) {
	root := filepath.Clean(filepath.Join("..", ".."))
	allowed := map[string]bool{
		filepath.Clean(filepath.Join("internal", "logutil", "walkthrough_urls.go")):      true,
		filepath.Clean(filepath.Join("internal", "logutil", "walkthrough_urls_test.go")): true,
	}

	err := filepath.WalkDir(root, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			switch d.Name() {
			case ".git", ".pc", "node_modules":
				return filepath.SkipDir
			}
			// Skip git worktrees embedded in the repo (have a .git file, not
			// dir) — but never apply this to root itself. pc agent sessions run
			// from inside a worktree, so root legitimately has a .git file
			// rather than a .git directory; skipping on that condition here
			// would SkipDir the walk's very first entry and silently visit
			// zero files.
			if path != root {
				if fi, serr := os.Stat(filepath.Join(path, ".git")); serr == nil && !fi.IsDir() {
					return filepath.SkipDir
				}
			}
			return nil
		}
		if !strings.HasSuffix(path, ".go") {
			return nil
		}
		rel, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		rel = filepath.Clean(rel)
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		text := string(data)
		for _, url := range expectedWalkthroughURLs {
			if strings.Contains(text, url) && !allowed[rel] {
				t.Fatalf("%s hardcodes walkthrough URL %q; use WalkthroughURL from internal/logutil/walkthrough_urls.go", rel, url)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatalf("walk source tree: %v", err)
	}
}
