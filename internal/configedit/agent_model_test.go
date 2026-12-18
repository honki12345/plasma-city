package configedit_test

import (
	"errors"
	"os"
	"strings"
	"testing"

	"github.com/honki12345/plasma-city/internal/config"
	"github.com/honki12345/plasma-city/internal/configedit"
	"github.com/honki12345/plasma-city/internal/fsys"
)

func TestSetAgentModel_WritesPatchAndKeepsComments(t *testing.T) {
	dir := t.TempDir()
	path := writeTOML(t, dir, `[workspace]
name = "test-city"

# 시장은 claude로 둔다
[[agent]]
name = "mayor"
provider = "claude"  # 고정
`)
	ed := configedit.NewEditor(fsys.OSFS{}, path)

	if err := ed.SetAgentModel("mayor", "claude-sonnet-5-5"); err != nil {
		t.Fatalf("SetAgentModel: %v", err)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	for _, keep := range []string{"# 시장은 claude로 둔다", "# 고정"} {
		if !strings.Contains(string(data), keep) {
			t.Fatalf("comment %q lost:\n%s", keep, data)
		}
	}
	expanded, _, err := config.LoadWithIncludes(fsys.OSFS{}, path)
	if err != nil {
		t.Fatalf("LoadWithIncludes: %v", err)
	}
	var got string
	for _, a := range expanded.Agents {
		if a.Name == "mayor" {
			got = a.OptionDefaults["model"]
		}
	}
	if got != "claude-sonnet-5-5" {
		t.Fatalf("expanded mayor model = %q, want claude-sonnet-5-5", got)
	}

	// Clearing removes the override (the appended block becomes identity-only
	// but stays valid); the agent no longer carries a model default.
	if err := ed.SetAgentModel("mayor", ""); err != nil {
		t.Fatalf("SetAgentModel(clear): %v", err)
	}
	expanded, _, err = config.LoadWithIncludes(fsys.OSFS{}, path)
	if err != nil {
		t.Fatalf("LoadWithIncludes after clear: %v", err)
	}
	for _, a := range expanded.Agents {
		if a.Name == "mayor" && a.OptionDefaults["model"] != "" {
			t.Fatalf("model still set after clear: %q", a.OptionDefaults["model"])
		}
	}
}

func TestSetAgentModel_Errors(t *testing.T) {
	dir := t.TempDir()
	path := writeTOML(t, dir, minimalCity())
	ed := configedit.NewEditor(fsys.OSFS{}, path)

	if err := ed.SetAgentModel("nobody", "claude-sonnet-5-5"); !errors.Is(err, configedit.ErrNotFound) {
		t.Fatalf("unknown agent err = %v, want ErrNotFound", err)
	}
	if err := ed.SetAgentModel("mayor", "bad model"); !errors.Is(err, configedit.ErrValidation) {
		t.Fatalf("invalid model err = %v, want ErrValidation", err)
	}
}
