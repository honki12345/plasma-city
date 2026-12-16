package config

import (
	"fmt"
	"sort"
	"strings"
)

// removedBuiltinProviders names built-in provider families Plasma City used to
// ship and has removed. A city that still names one fails at config load with
// an explicit "not supported" error instead of the generic "unknown provider"
// or "unknown base" message, so the operator learns the provider is gone on
// purpose rather than mistyped.
var removedBuiltinProviders = map[string]string{
	"zcode": "ZCode (Z.ai GLM harness) was removed from Plasma City",
}

// ErrRemovedProvider reports a config that names a removed built-in provider.
type ErrRemovedProvider struct {
	Provider string
	Where    []string
}

func (e *ErrRemovedProvider) Error() string {
	reason := removedBuiltinProviders[e.Provider]
	return fmt.Sprintf("provider %q is not supported: %s; remove it from %s", e.Provider, reason, strings.Join(e.Where, ", "))
}

// RemovedProviderReason returns why name is no longer a supported provider,
// or "" when it is not a removed built-in.
func RemovedProviderReason(name string) string {
	return removedBuiltinProviders[strings.TrimSpace(name)]
}

// ValidateRemovedProviders rejects any reference to a removed built-in
// provider: a [providers.<name>] table, a base/command that points at it, or
// a workspace/agent/agent_defaults provider that names it.
func ValidateRemovedProviders(cfg *City) error {
	if cfg == nil {
		return nil
	}
	found := map[string][]string{}
	note := func(provider, where string) {
		provider = strings.TrimSpace(provider)
		if provider == "" {
			return
		}
		if _, removed := removedBuiltinProviders[provider]; removed {
			found[provider] = append(found[provider], where)
		}
	}
	names := make([]string, 0, len(cfg.Providers))
	for name := range cfg.Providers {
		names = append(names, name)
	}
	sort.Strings(names)
	for _, name := range names {
		spec := cfg.Providers[name]
		note(name, fmt.Sprintf("[providers.%s]", name))
		if spec.Base != nil {
			base := strings.TrimSpace(*spec.Base)
			base = strings.TrimPrefix(base, BasePrefixBuiltin)
			note(base, fmt.Sprintf("[providers.%s] base", name))
		}
		if strings.TrimSpace(spec.Command) == removedProviderCommand("zcode") {
			note("zcode", fmt.Sprintf("[providers.%s] command", name))
		}
	}
	note(cfg.Workspace.Provider, "workspace.provider")
	note(cfg.AgentDefaults.Provider, "[agent_defaults] provider")
	for _, agent := range cfg.Agents {
		note(agent.Provider, fmt.Sprintf("agent %q provider", agent.QualifiedName()))
	}
	if len(found) == 0 {
		return nil
	}
	providers := make([]string, 0, len(found))
	for provider := range found {
		providers = append(providers, provider)
	}
	sort.Strings(providers)
	return &ErrRemovedProvider{Provider: providers[0], Where: found[providers[0]]}
}

// removedProviderCommand is the launcher the removed provider used, so a
// custom provider that still runs it is rejected too.
func removedProviderCommand(provider string) string {
	switch provider {
	case "zcode":
		return "zcode-repl"
	default:
		return ""
	}
}
