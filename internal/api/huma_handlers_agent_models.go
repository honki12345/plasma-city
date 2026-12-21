package api

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/honki12345/plasma-city/internal/config"
)

// AgentModelMutator is optionally implemented by State to record the model an
// agent's next sessions launch with (option_defaults.model on the agent's
// [[patches.agent]] block). It is a capability interface rather than a
// StateMutator method so test fakes need not grow it.
type AgentModelMutator interface {
	SetAgentModel(name, model string) error
}

// AgentModelChoice is one selectable model for an agent.
type AgentModelChoice struct {
	Value     string `json:"value" doc:"Model id passed to the provider (e.g. claude-sonnet-5-5, or gpt-6.3-astra:medium with a thinking level)."`
	Label     string `json:"label" doc:"Human label for the model (without the thinking level)."`
	Model     string `json:"model,omitempty" doc:"Model id without the thinking level; set on the choices of a model that offers thinking levels."`
	Thinking  string `json:"thinking,omitempty" doc:"Thinking level appended to the model id (off, minimal, low, medium, high, xhigh, max); empty: the provider default."`
	Reasoning bool   `json:"reasoning,omitempty" doc:"The model supports thinking levels."`
}

// piThinkingLevels are the thinking levels pi accepts as a ":<level>" suffix
// on --model (pi --help: off, minimal, low, medium, high, xhigh, max).
var piThinkingLevels = []string{"off", "minimal", "low", "medium", "high", "xhigh", "max"}

// splitThinking splits "model:level" into the model id and a known thinking
// level. Ids whose suffix is not a thinking level (gpt-oss:20b) stay whole.
func splitThinking(value string) (model, thinking string) {
	i := strings.LastIndex(value, ":")
	if i <= 0 {
		return value, ""
	}
	for _, level := range piThinkingLevels {
		if value[i+1:] == level {
			return value[:i], level
		}
	}
	return value, ""
}

// AgentModelItem describes one agent's model setting.
type AgentModelItem struct {
	Name         string             `json:"name" doc:"Agent qualified name (e.g. inbox.impl)."`
	Provider     string             `json:"provider" doc:"Provider the agent launches with."`
	Model        string             `json:"model,omitempty" doc:"Model the agent's next session launches with (empty: provider default)."`
	DefaultModel string             `json:"default_model,omitempty" doc:"Model the agent would launch with without its own override."`
	Override     string             `json:"override,omitempty" doc:"The agent's own model override (option_defaults.model), empty when none."`
	Choices      []AgentModelChoice `json:"choices" doc:"Models that can be selected for this agent."`
}

// AgentModelsBody is the response body for GET /v0/city/{cityName}/agent-models.
type AgentModelsBody struct {
	Items []AgentModelItem `json:"items" doc:"Agents whose model can be chosen."`
}

// AgentModelsInput is the Huma input for GET /v0/city/{cityName}/agent-models.
type AgentModelsInput struct {
	CityScope
}

// AgentModelSetInput is the Huma input for PUT /v0/city/{cityName}/agent-models.
type AgentModelSetInput struct {
	CityScope
	Body struct {
		Name  string `json:"name" minLength:"1" doc:"Agent qualified name (e.g. inbox.verifier)."`
		Model string `json:"model" doc:"Model id for the agent's next sessions; empty removes the agent's override."`
	}
}

// AgentModelSetResponse is the response for PUT /v0/city/{cityName}/agent-models.
type AgentModelSetResponse struct {
	Body struct {
		Status string `json:"status" doc:"Operation result." example:"ok"`
		Name   string `json:"name" doc:"Agent qualified name."`
		Model  string `json:"model" doc:"Model recorded for the agent's next sessions (empty: override removed)."`
	}
}

// humaHandleAgentModels is the Huma-typed handler for
// GET /v0/city/{cityName}/agent-models.
func (s *Server) humaHandleAgentModels(_ context.Context, _ *AgentModelsInput) (*IndexOutput[AgentModelsBody], error) {
	cfg := s.state.Config()
	items := []AgentModelItem{}
	if cfg != nil {
		items = agentModelItems(cfg, piModelsCatalog)
	}
	return &IndexOutput[AgentModelsBody]{
		Index: s.latestIndex(),
		Body:  AgentModelsBody{Items: items},
	}, nil
}

// humaHandleAgentModelSet is the Huma-typed handler for
// PUT /v0/city/{cityName}/agent-models.
func (s *Server) humaHandleAgentModelSet(_ context.Context, input *AgentModelSetInput) (*AgentModelSetResponse, error) {
	mm, ok := s.state.(AgentModelMutator)
	if !ok {
		return nil, errMutationsNotSupported
	}
	name := strings.TrimSpace(input.Body.Name)
	model := strings.TrimSpace(input.Body.Model)
	if err := mm.SetAgentModel(name, model); err != nil {
		return nil, mutationError(err)
	}
	resp := &AgentModelSetResponse{}
	resp.Body.Status = "ok"
	resp.Body.Name = name
	resp.Body.Model = model
	return resp, nil
}

// modelCatalogFunc returns extra model choices for a resolved provider (for
// pi: the models of the --provider it launches with, from pi's models.json).
type modelCatalogFunc func(rp *config.ResolvedProvider, provider string) []AgentModelChoice

// agentModelItems lists the configured agents whose provider exposes a model
// option, with the model each launches with next.
func agentModelItems(cfg *config.City, catalog modelCatalogFunc) []AgentModelItem {
	// Only the launch args are read here; the binary need not be on PATH.
	lookPath := func(name string) (string, error) { return name, nil }
	items := []AgentModelItem{}
	for i := range cfg.Agents {
		agent := cfg.Agents[i]
		if agent.Implicit || agent.StartCommand != "" {
			continue
		}
		rp, err := config.ResolveProvider(&agent, &cfg.Workspace, cfg.Providers, lookPath)
		if err != nil || !hasModelOption(rp) {
			continue
		}
		model, provider := launchModel(rp)

		base := agent
		base.OptionDefaults = nil
		for k, v := range agent.OptionDefaults {
			if k == config.ModelOptionKey {
				continue
			}
			if base.OptionDefaults == nil {
				base.OptionDefaults = map[string]string{}
			}
			base.OptionDefaults[k] = v
		}
		defaultModel := model
		if baseRP, err := config.ResolveProvider(&base, &cfg.Workspace, cfg.Providers, lookPath); err == nil {
			defaultModel, _ = launchModel(baseRP)
		}

		item := AgentModelItem{
			Name:         agent.QualifiedName(),
			Provider:     rp.Name,
			Model:        model,
			DefaultModel: defaultModel,
			Override:     agent.OptionDefaults[config.ModelOptionKey],
		}
		item.Choices = modelChoices(rp, provider, catalog, model, defaultModel)
		items = append(items, item)
	}
	sort.SliceStable(items, func(a, b int) bool { return items[a].Name < items[b].Name })
	return items
}

func hasModelOption(rp *config.ResolvedProvider) bool {
	for _, opt := range rp.OptionsSchema {
		if opt.Key == config.ModelOptionKey {
			return true
		}
	}
	return false
}

// launchModel returns the model (and --provider) the resolved provider
// launches with: the last --model/-m and --provider in its args followed by
// the schema default args, the same order the session command is built in.
func launchModel(rp *config.ResolvedProvider) (model, provider string) {
	args := append(append([]string(nil), rp.Args...), rp.ResolveDefaultArgs()...)
	for i := 0; i < len(args); i++ {
		arg := args[i]
		switch {
		case (arg == "--model" || arg == "-m") && i+1 < len(args):
			model = args[i+1]
			i++
		case strings.HasPrefix(arg, "--model="):
			model = strings.TrimPrefix(arg, "--model=")
		case arg == "--provider" && i+1 < len(args):
			provider = args[i+1]
			i++
		case strings.HasPrefix(arg, "--provider="):
			provider = strings.TrimPrefix(arg, "--provider=")
		}
	}
	return model, provider
}

// modelChoices merges the provider schema's model choices, the catalog's
// models, and the agent's current/default model (so the selection always
// shows what is set), without duplicates. A catalog model that supports
// thinking is followed by one choice per thinking level ("<id>:<level>"),
// so one selection picks both the model and how hard it thinks.
func modelChoices(rp *config.ResolvedProvider, provider string, catalog modelCatalogFunc, current ...string) []AgentModelChoice {
	choices := []AgentModelChoice{}
	seen := map[string]bool{}
	labels := map[string]string{}
	addChoice := func(c AgentModelChoice) {
		if c.Value == "" || seen[c.Value] {
			return
		}
		seen[c.Value] = true
		if c.Label == "" {
			c.Label = c.Value
		}
		choices = append(choices, c)
	}
	add := func(value, label string) {
		addChoice(AgentModelChoice{Value: value, Label: label})
	}
	if catalog != nil {
		for _, c := range catalog(rp, provider) {
			if c.Value == "" {
				continue
			}
			labels[c.Value] = c.Label
			if !c.Reasoning {
				add(c.Value, c.Label)
				continue
			}
			addChoice(AgentModelChoice{Value: c.Value, Label: c.Label, Model: c.Value, Reasoning: true})
			for _, level := range piThinkingLevels {
				addChoice(AgentModelChoice{
					Value:     c.Value + ":" + level,
					Label:     c.Label,
					Model:     c.Value,
					Thinking:  level,
					Reasoning: true,
				})
			}
		}
	}
	if provider == "" {
		for _, opt := range rp.OptionsSchema {
			if opt.Key != config.ModelOptionKey {
				continue
			}
			for _, c := range opt.Choices {
				add(c.Value, c.Label)
			}
		}
	}
	for _, v := range current {
		model, thinking := splitThinking(v)
		if thinking == "" {
			add(v, "")
			continue
		}
		label := labels[model]
		if label == "" {
			label = model
		}
		addChoice(AgentModelChoice{Value: v, Label: label, Model: model, Thinking: thinking, Reasoning: true})
	}
	return choices
}

// piModelsCatalog reads pi's models.json ($PI_CODING_AGENT_DIR or
// ~/.pi/agent) and returns the models of the provider the agent launches
// with. Non-pi providers and unreadable files yield nothing.
func piModelsCatalog(rp *config.ResolvedProvider, provider string) []AgentModelChoice {
	if provider == "" || (rp.BuiltinAncestor != "pi" && rp.Kind != "pi") {
		return nil
	}
	dir := strings.TrimSpace(rp.Env["PI_CODING_AGENT_DIR"])
	if dir == "" {
		dir = strings.TrimSpace(os.Getenv("PI_CODING_AGENT_DIR"))
	}
	if dir == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return nil
		}
		dir = filepath.Join(home, ".pi", "agent")
	}
	return readPiModels(filepath.Join(dir, "models.json"), provider)
}

func readPiModels(path, provider string) []AgentModelChoice {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	var doc struct {
		Providers map[string]struct {
			Models []struct {
				ID        string `json:"id"`
				Name      string `json:"name"`
				Reasoning bool   `json:"reasoning"`
			} `json:"models"`
		} `json:"providers"`
	}
	if err := json.Unmarshal(data, &doc); err != nil {
		return nil
	}
	p, ok := doc.Providers[provider]
	if !ok {
		return nil
	}
	out := make([]AgentModelChoice, 0, len(p.Models))
	for _, m := range p.Models {
		if m.ID == "" {
			continue
		}
		out = append(out, AgentModelChoice{Value: m.ID, Label: m.Name, Reasoning: m.Reasoning})
	}
	return out
}
