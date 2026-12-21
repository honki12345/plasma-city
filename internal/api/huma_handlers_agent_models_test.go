package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/honki12345/plasma-city/internal/config"
	"github.com/honki12345/plasma-city/internal/configedit"
)

// agentModelsTestCity mirrors calabii: pi providers pin the model in
// args_append, one agent overrides it through option_defaults.
func agentModelsTestCity() *config.City {
	return &config.City{
		Workspace: config.Workspace{Name: "test-city", Provider: "pi"},
		Providers: map[string]config.ProviderSpec{
			"pi": {
				Base:       strPtr("builtin:pi"),
				ArgsAppend: []string{"--approve", "--provider", "harness", "--model", "claude-opus-5-5"},
			},
			"pi-mayor": {
				Base:       strPtr("pi"),
				ArgsAppend: []string{"--approve", "--provider", "harness", "--model", "claude-opus-5-5"},
			},
		},
		Agents: []config.Agent{
			{Name: "verifier", BindingName: "inbox", Provider: "pi", OptionDefaults: map[string]string{"model": "claude-sonnet-5-5"}},
			{Name: "impl", BindingName: "inbox", Provider: "pi"},
			{Name: "mayor", BindingName: "inbox", Provider: "pi-mayor"},
			{Name: "control-dispatcher", StartCommand: "pc convoy control --serve"},
			{Name: "pi", Provider: "pi", Implicit: true},
		},
	}
}

func strPtr(s string) *string { return &s }

func testModelCatalog(_ *config.ResolvedProvider, provider string) []AgentModelChoice {
	if provider != "harness" {
		return nil
	}
	return []AgentModelChoice{
		{Value: "claude-opus-5-5", Label: "Claude Opus 5.5"},
		{Value: "claude-sonnet-5-5", Label: "Claude Sonnet 5.5"},
		{Value: "gemini-3.8-flash", Label: "Gemini 3.8 Flash"},
	}
}

func TestAgentModelItems_EffectiveDefaultAndOverride(t *testing.T) {
	items := agentModelItems(agentModelsTestCity(), testModelCatalog)
	byName := map[string]AgentModelItem{}
	for _, it := range items {
		byName[it.Name] = it
	}
	if len(items) != 3 {
		t.Fatalf("items = %+v, want inbox.impl/mayor/verifier only", items)
	}
	if got := []string{items[0].Name, items[1].Name, items[2].Name}; strings.Join(got, ",") != "inbox.impl,inbox.mayor,inbox.verifier" {
		t.Fatalf("order = %v", got)
	}

	impl := byName["inbox.impl"]
	if impl.Model != "claude-opus-5-5" || impl.DefaultModel != "claude-opus-5-5" || impl.Override != "" || impl.Provider != "pi" {
		t.Fatalf("impl = %+v", impl)
	}
	ver := byName["inbox.verifier"]
	if ver.Model != "claude-sonnet-5-5" || ver.DefaultModel != "claude-opus-5-5" || ver.Override != "claude-sonnet-5-5" {
		t.Fatalf("verifier = %+v", ver)
	}
	mayor := byName["inbox.mayor"]
	if mayor.Model != "claude-opus-5-5" || mayor.Provider != "pi-mayor" {
		t.Fatalf("mayor = %+v", mayor)
	}
	if len(ver.Choices) != 3 || ver.Choices[0].Value != "claude-opus-5-5" || ver.Choices[2].Label != "Gemini 3.8 Flash" {
		t.Fatalf("choices = %+v", ver.Choices)
	}
}

func TestAgentModelItems_CurrentModelAlwaysSelectable(t *testing.T) {
	cfg := agentModelsTestCity()
	cfg.Agents[1].OptionDefaults = map[string]string{"model": "custom-model-x"}
	for _, it := range agentModelItems(cfg, testModelCatalog) {
		if it.Name != "inbox.impl" {
			continue
		}
		last := it.Choices[len(it.Choices)-1]
		if it.Model != "custom-model-x" || last.Value != "custom-model-x" {
			t.Fatalf("impl = %+v", it)
		}
		return
	}
	t.Fatal("inbox.impl missing")
}

func reasoningModelCatalog(_ *config.ResolvedProvider, provider string) []AgentModelChoice {
	if provider != "harness" {
		return nil
	}
	return []AgentModelChoice{
		{Value: "claude-opus-5-5", Label: "Claude Opus 5.5"},
		{Value: "gpt-6.3-astra", Label: "GPT 6.3 Astra", Reasoning: true},
	}
}

func TestAgentModelItems_ThinkingLevelChoices(t *testing.T) {
	cfg := agentModelsTestCity()
	cfg.Agents[1].OptionDefaults = map[string]string{"model": "gpt-6.3-astra:medium"}
	var impl AgentModelItem
	for _, it := range agentModelItems(cfg, reasoningModelCatalog) {
		if it.Name == "inbox.impl" {
			impl = it
		}
	}
	if impl.Model != "gpt-6.3-astra:medium" || impl.Override != "gpt-6.3-astra:medium" {
		t.Fatalf("impl = %+v", impl)
	}
	values := []string{}
	for _, c := range impl.Choices {
		values = append(values, c.Value)
	}
	want := "claude-opus-5-5,gpt-6.3-astra,gpt-6.3-astra:off,gpt-6.3-astra:minimal,gpt-6.3-astra:low,gpt-6.3-astra:medium,gpt-6.3-astra:high,gpt-6.3-astra:xhigh,gpt-6.3-astra:max"
	if got := strings.Join(values, ","); got != want {
		t.Fatalf("choices = %s\nwant      %s", got, want)
	}
	medium := impl.Choices[5]
	if medium.Label != "GPT 6.3 Astra" || medium.Model != "gpt-6.3-astra" || medium.Thinking != "medium" || !medium.Reasoning {
		t.Fatalf("medium = %+v", medium)
	}
	if plain := impl.Choices[1]; plain.Model != "gpt-6.3-astra" || plain.Thinking != "" || !plain.Reasoning {
		t.Fatalf("plain = %+v", plain)
	}
	if opus := impl.Choices[0]; opus.Model != "" || opus.Thinking != "" || opus.Reasoning {
		t.Fatalf("opus = %+v", opus)
	}
}

func TestAgentModelItems_UnknownModelWithThinkingStaysSelectable(t *testing.T) {
	cfg := agentModelsTestCity()
	cfg.Agents[1].OptionDefaults = map[string]string{"model": "custom-x:high"}
	for _, it := range agentModelItems(cfg, testModelCatalog) {
		if it.Name != "inbox.impl" {
			continue
		}
		last := it.Choices[len(it.Choices)-1]
		if last.Value != "custom-x:high" || last.Model != "custom-x" || last.Thinking != "high" || last.Label != "custom-x" {
			t.Fatalf("last = %+v", last)
		}
		return
	}
	t.Fatal("inbox.impl missing")
}

func TestSplitThinking(t *testing.T) {
	for in, want := range map[string][2]string{
		"gpt-6.3-astra:medium": {"gpt-6.3-astra", "medium"},
		"gpt-6.3-astra:off":    {"gpt-6.3-astra", "off"},
		"gpt-oss:20b":          {"gpt-oss:20b", ""},
		"claude-opus-5-5":      {"claude-opus-5-5", ""},
		":high":                {":high", ""},
	} {
		m, th := splitThinking(in)
		if m != want[0] || th != want[1] {
			t.Errorf("splitThinking(%q) = (%q, %q), want %v", in, m, th, want)
		}
	}
}

func TestReadPiModels(t *testing.T) {
	path := filepath.Join(t.TempDir(), "models.json")
	doc := `{"providers":{"harness":{"models":[{"id":"claude-opus-5-5","name":"Claude Opus 5.5 (하네스)"},{"id":"gpt-6.3-astra","name":"GPT 6.3 Astra (하네스)","reasoning":true},{"id":""}]},"other":{"models":[{"id":"x"}]}}}`
	if err := os.WriteFile(path, []byte(doc), 0o644); err != nil {
		t.Fatal(err)
	}
	got := readPiModels(path, "harness")
	if len(got) != 2 || got[0].Value != "claude-opus-5-5" || got[0].Label != "Claude Opus 5.5 (하네스)" || got[0].Reasoning || !got[1].Reasoning {
		t.Fatalf("got %+v", got)
	}
	if readPiModels(path, "missing") != nil || readPiModels(filepath.Join(t.TempDir(), "nope.json"), "harness") != nil {
		t.Fatal("missing provider/file should yield nil")
	}
}

type agentModelMutatorState struct {
	*fakeMutatorState
	setName, setModel string
	err               error
}

func (s *agentModelMutatorState) SetAgentModel(name, model string) error {
	if s.err != nil {
		return s.err
	}
	s.setName, s.setModel = name, model
	return nil
}

func TestHandleAgentModels_ListAndSet(t *testing.T) {
	fs := &agentModelMutatorState{fakeMutatorState: newFakeMutatorState(t)}
	fs.cfg = agentModelsTestCity()
	h := newTestCityHandler(t, fs)

	req := httptest.NewRequest("GET", cityURL(fs.fakeState, "/agent-models"), nil)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("GET status = %d; body = %s", w.Code, w.Body.String())
	}
	var body AgentModelsBody
	if err := json.NewDecoder(w.Body).Decode(&body); err != nil {
		t.Fatal(err)
	}
	if len(body.Items) != 3 || body.Items[2].Name != "inbox.verifier" || body.Items[2].Model != "claude-sonnet-5-5" {
		t.Fatalf("items = %+v", body.Items)
	}

	req = httptest.NewRequest("PUT", cityURL(fs.fakeState, "/agent-models"), strings.NewReader(`{"name":"inbox.impl","model":" gemini-3.8-flash "}`))
	req.Header.Set("X-GC-Request", "true")
	req.Header.Set("Content-Type", "application/json")
	w = httptest.NewRecorder()
	h.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("PUT status = %d; body = %s", w.Code, w.Body.String())
	}
	if fs.setName != "inbox.impl" || fs.setModel != "gemini-3.8-flash" {
		t.Fatalf("SetAgentModel got (%q, %q)", fs.setName, fs.setModel)
	}

	fs.err = errors.Join(configedit.ErrNotFound, errors.New(`agent "nobody"`))
	req = httptest.NewRequest("PUT", cityURL(fs.fakeState, "/agent-models"), strings.NewReader(`{"name":"nobody","model":"x"}`))
	req.Header.Set("X-GC-Request", "true")
	req.Header.Set("Content-Type", "application/json")
	w = httptest.NewRecorder()
	h.ServeHTTP(w, req)
	if w.Code != http.StatusNotFound {
		t.Fatalf("unknown agent status = %d, want 404; body = %s", w.Code, w.Body.String())
	}
}

func TestHandleAgentModelSet_NotSupported(t *testing.T) {
	fs := newFakeState(t)
	h := newTestCityHandler(t, fs)
	req := httptest.NewRequest("PUT", cityURL(fs, "/agent-models"), strings.NewReader(`{"name":"worker","model":"x"}`))
	req.Header.Set("X-GC-Request", "true")
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	if w.Code != http.StatusNotImplemented {
		t.Fatalf("status = %d, want 501; body = %s", w.Code, w.Body.String())
	}
}
