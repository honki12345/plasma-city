package builtinpacks

import (
	"errors"
	"io/fs"
	"testing"
)

// TestBundledCoreEmbedsOverlayFiles pins that a bundled pack's embedded FS
// carries its dot-directory overlay files (which a plain //go:embed pattern
// would silently skip) and none of its Go sources.
func TestBundledCoreEmbedsOverlayFiles(t *testing.T) {
	pack, ok := ByName("core")
	if !ok {
		t.Fatal("missing bundled core pack")
	}
	if _, err := fs.Stat(pack.FS, "overlay/per-provider/codex/.codex/hooks.json"); err != nil {
		t.Fatalf("bundled core pack missing codex overlay hooks: %v", err)
	}
	if _, err := fs.Stat(pack.FS, "embed.go"); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("embed.go stat err = %v, want not exist in embedded pack data", err)
	}
}
