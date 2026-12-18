package config

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/honki12345/plasma-city/internal/fsys"
)

const agentModelCityTOML = `[workspace]
provider = "pi"

[providers.pi]
base = "builtin:pi"
# 모델은 도시 기본값
args_append = ["--provider", "harness", "--model", "claude-opus-5-5"]

[[patches.agent]]
name = "inbox.impl"
provider = "pi"
max_active_sessions = 20  # 훈기님 「다 20개씩」

[[patches.agent]]
name = "inbox.verifier"
provider = "pi"
option_defaults = { permission_mode = "plan" }  # 계획 모드

# 감독: 일 있을 때만 뜸
[[patches.agent]]
name = "inbox.witness"
provider = "pi"
`

func TestSetAgentPatchModelBytes_AddsLineAfterLastKey(t *testing.T) {
	got, err := setAgentPatchModelBytes([]byte(agentModelCityTOML), "", "inbox.impl", "claude-sonnet-5-5")
	if err != nil {
		t.Fatal(err)
	}
	want := strings.Replace(agentModelCityTOML,
		"max_active_sessions = 20  # 훈기님 「다 20개씩」\n",
		"max_active_sessions = 20  # 훈기님 「다 20개씩」\noption_defaults = { model = \"claude-sonnet-5-5\" }\n", 1)
	if string(got) != want {
		t.Fatalf("got:\n%s\nwant:\n%s", got, want)
	}
	if err := verifyAgentPatchModel(got, "", "inbox.impl", "claude-sonnet-5-5"); err != nil {
		t.Fatal(err)
	}
}

func TestSetAgentPatchModelBytes_InsertsBeforeNextBlockComment(t *testing.T) {
	// The a block is followed by a comment that introduces the next block;
	// the new key must land before it, right after a's last key.
	doc := "[[patches.agent]]\nname = \"a\"\nprovider = \"pi\"\n\n# b 설명\n[[patches.agent]]\nname = \"b\"\n"
	got, err := setAgentPatchModelBytes([]byte(doc), "", "a", "claude-haiku-5-5")
	if err != nil {
		t.Fatal(err)
	}
	want := "[[patches.agent]]\nname = \"a\"\nprovider = \"pi\"\noption_defaults = { model = \"claude-haiku-5-5\" }\n\n# b 설명\n[[patches.agent]]\nname = \"b\"\n"
	if string(got) != want {
		t.Fatalf("got:\n%s\nwant:\n%s", got, want)
	}
}

func TestSetAgentPatchModelBytes_MergesExistingInlineTable(t *testing.T) {
	got, err := setAgentPatchModelBytes([]byte(agentModelCityTOML), "", "inbox.verifier", "gemini-3.8-flash")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(got), `option_defaults = { model = "gemini-3.8-flash", permission_mode = "plan" }  # 계획 모드`) {
		t.Fatalf("inline table not merged:\n%s", got)
	}
	// Clearing the model keeps the other key and the comment.
	cleared, err := setAgentPatchModelBytes(got, "", "inbox.verifier", "")
	if err != nil {
		t.Fatal(err)
	}
	if string(cleared) != strings.Replace(agentModelCityTOML,
		`option_defaults = { permission_mode = "plan" }  # 계획 모드`,
		`option_defaults = { permission_mode = "plan" }  # 계획 모드`, 1) {
		t.Fatalf("clear did not restore original:\n%s", cleared)
	}
}

func TestSetAgentPatchModelBytes_ClearRemovesLineAndRoundTrips(t *testing.T) {
	set, err := setAgentPatchModelBytes([]byte(agentModelCityTOML), "", "inbox.impl", "claude-sonnet-5-5")
	if err != nil {
		t.Fatal(err)
	}
	changed, err := setAgentPatchModelBytes(set, "", "inbox.impl", "claude-opus-5-5")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Count(string(changed), "option_defaults = { model =") != 1 || !strings.Contains(string(changed), `model = "claude-opus-5-5"`) {
		t.Fatalf("model not replaced in place:\n%s", changed)
	}
	cleared, err := setAgentPatchModelBytes(changed, "", "inbox.impl", "")
	if err != nil {
		t.Fatal(err)
	}
	if string(cleared) != agentModelCityTOML {
		t.Fatalf("clear did not restore original bytes:\n%s", cleared)
	}
}

func TestSetAgentPatchModelBytes_AppendsBlockForUnpatchedAgent(t *testing.T) {
	got, err := setAgentPatchModelBytes([]byte(agentModelCityTOML), "", "inbox.mayor", "claude-opus-5-5")
	if err != nil {
		t.Fatal(err)
	}
	want := agentModelCityTOML + "\n[[patches.agent]]\nname = \"inbox.mayor\"\noption_defaults = { model = \"claude-opus-5-5\" }\n"
	if string(got) != want {
		t.Fatalf("got:\n%s", got)
	}
	// Clearing the appended block removes it again, byte for byte.
	back, err := setAgentPatchModelBytes(got, "", "inbox.mayor", "")
	if err != nil {
		t.Fatal(err)
	}
	if string(back) != agentModelCityTOML {
		t.Fatalf("clear did not remove the appended block:\n%q", back)
	}
	// Clearing an agent with no block is a no-op.
	same, err := setAgentPatchModelBytes([]byte(agentModelCityTOML), "", "inbox.mayor", "")
	if err != nil {
		t.Fatal(err)
	}
	if string(same) != agentModelCityTOML {
		t.Fatalf("clear without block changed bytes")
	}
}

func TestSetAgentPatchModelBytes_RefusesUnhandledShapes(t *testing.T) {
	cases := map[string]string{
		"dotted key": "[[patches.agent]]\nname = \"a\"\noption_defaults.model = \"x\"\n",
		"sub-table":  "[[patches.agent]]\nname = \"a\"\n\n[patches.agent.option_defaults]\nmodel = \"x\"\n",
		"duplicate":  "[[patches.agent]]\nname = \"a\"\n\n[[patches.agent]]\nname = \"a\"\n",
	}
	for label, doc := range cases {
		if _, err := setAgentPatchModelBytes([]byte(doc), "", "a", "claude-sonnet-5-5"); err == nil {
			t.Errorf("%s: expected refusal", label)
		}
	}
}

func TestSetAgentPatchModelForEdit_WritesAndPreservesComments(t *testing.T) {
	dir := t.TempDir()
	cityPath := filepath.Join(dir, "city.toml")
	if err := os.WriteFile(cityPath, []byte(agentModelCityTOML), 0o644); err != nil {
		t.Fatal(err)
	}
	cfg, err := Load(fsys.OSFS{}, cityPath)
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if err := SetAgentPatchModelForEdit(fsys.OSFS{}, cityPath, cfg, "", "inbox.impl", "claude-sonnet-5-5"); err != nil {
		t.Fatalf("SetAgentPatchModelForEdit: %v", err)
	}
	data, err := os.ReadFile(cityPath)
	if err != nil {
		t.Fatal(err)
	}
	for _, comment := range []string{"# 모델은 도시 기본값", "# 훈기님 「다 20개씩」", "# 계획 모드", "# 감독: 일 있을 때만 뜸"} {
		if !strings.Contains(string(data), comment) {
			t.Errorf("comment %q lost:\n%s", comment, data)
		}
	}
	reloaded, err := Load(fsys.OSFS{}, cityPath)
	if err != nil {
		t.Fatalf("reload: %v", err)
	}
	found := false
	for _, p := range reloaded.Patches.Agents {
		if p.Name == "inbox.impl" {
			found = true
			if p.OptionDefaults[ModelOptionKey] != "claude-sonnet-5-5" {
				t.Fatalf("model = %q", p.OptionDefaults[ModelOptionKey])
			}
			if p.MaxActiveSessions == nil || *p.MaxActiveSessions != 20 {
				t.Fatalf("max_active_sessions lost: %v", p.MaxActiveSessions)
			}
		}
	}
	if !found {
		t.Fatal("inbox.impl patch missing after edit")
	}

	if err := SetAgentPatchModelForEdit(fsys.OSFS{}, cityPath, cfg, "", "inbox.impl", "bad model"); err == nil {
		t.Fatal("expected invalid model to be rejected")
	}
}

func TestSetAgentPatchModelForEdit_RefusalWrapsSentinel(t *testing.T) {
	dir := t.TempDir()
	cityPath := filepath.Join(dir, "city.toml")
	doc := "[workspace]\nprovider = \"pi\"\n\n[[patches.agent]]\nname = \"a\"\noption_defaults.model = \"x\"\n"
	if err := os.WriteFile(cityPath, []byte(doc), 0o644); err != nil {
		t.Fatal(err)
	}
	cfg, err := Load(fsys.OSFS{}, cityPath)
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	err = SetAgentPatchModelForEdit(fsys.OSFS{}, cityPath, cfg, "", "a", "y")
	if !errors.Is(err, ErrSurgicalAgentEditUnsupported) {
		t.Fatalf("err = %v, want ErrSurgicalAgentEditUnsupported", err)
	}
	data, _ := os.ReadFile(cityPath)
	if string(data) != doc {
		t.Fatal("refused edit changed the file")
	}
}

func TestValidateModelValue(t *testing.T) {
	for _, ok := range []string{"", "claude-opus-5-5", "gemini-3.8-flash", "gpt-oss:20b", "openai/gpt-5"} {
		if err := ValidateModelValue(ok); err != nil {
			t.Errorf("%q: %v", ok, err)
		}
	}
	for _, bad := range []string{"bad model", "-x", "a\"b", "a\nb"} {
		if err := ValidateModelValue(bad); err == nil {
			t.Errorf("%q: expected error", bad)
		}
	}
}
