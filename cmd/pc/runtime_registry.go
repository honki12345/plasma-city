package main

import (
	"fmt"
	"sort"
	"strings"

	"github.com/honki12345/plasma-city/internal/config"
	"github.com/honki12345/plasma-city/internal/runtime"
	sessionacp "github.com/honki12345/plasma-city/internal/runtime/acp"
	sessionherdr "github.com/honki12345/plasma-city/internal/runtime/herdr"
	"github.com/honki12345/plasma-city/internal/runtime/registry"
	sessionrex "github.com/honki12345/plasma-city/internal/runtime/rex"
	sessionsubprocess "github.com/honki12345/plasma-city/internal/runtime/subprocess"
	sessiont3bridge "github.com/honki12345/plasma-city/internal/runtime/t3bridge"
)

// removedRuntimeNames are session provider selections Plasma City no longer
// ships. tmux was removed outright (Rex is the only terminal runtime); exec,
// ssh, k8s and hybrid all drove an in-box tmux session and went with it.
// Selecting one is a configuration error that names the replacement, never a
// silent fall-through to the default. They are rejected in resolveWorkerSpec
// and by config validation rather than registered, so the registry catalog
// lists only runtimes that construct a provider.
var removedRuntimeNames = []string{"tmux", "k8s", "hybrid"}

// removedRuntimePrefixes are the prefix forms of removed runtimes.
var removedRuntimePrefixes = []string{"exec:", "ssh:"}

// errRuntimeRemoved builds the operator-facing error for a removed runtime.
func errRuntimeRemoved(name string) error {
	return fmt.Errorf("session provider %q is not supported: Plasma City runs agents in Rex only; set [session] provider = \"rex\" (or omit it)", name)
}

// isRemovedRuntimeName reports whether name selects a removed runtime.
func isRemovedRuntimeName(name string) bool {
	name = strings.TrimSpace(name)
	for _, n := range removedRuntimeNames {
		if name == n {
			return true
		}
	}
	for _, p := range removedRuntimePrefixes {
		if strings.HasPrefix(name, p) {
			return !(p == "exec:" && isLegacyT3BridgeExecScript(strings.TrimPrefix(name, p)))
		}
	}
	return false
}

// runtimeRegistry resolves session provider selection names. Builtins
// register below; pack-declared runtimes register per city via
// runtimeRegistryForCity — this registry itself is never mutated after
// construction. The behavior contract for selection lives in
// internal/runtime/REQUIREMENTS.md (RUNTIME-SEL rows).
var runtimeRegistry = buildRuntimeRegistry()

// buildRuntimeRegistry registers the builtin runtime providers. Each
// registration mirrors one arm of the pre-registry selection switch;
// constructor helpers (providerStateDir) stay in providers.go. Rex is the
// default (fallback) runtime.
func buildRuntimeRegistry() *registry.Registry {
	r := registry.New()
	// Registration failures here are programmer errors (duplicate or
	// blank builtin names) caught by cmd/pc tests; they cannot occur at
	// runtime from configuration input.
	must := func(err error) {
		if err != nil {
			panic("building runtime registry: " + err.Error())
		}
	}

	must(r.Register("fake", func(_ string, _ config.SessionConfig, _, _ string) (runtime.Provider, error) {
		return runtime.NewFake(), nil
	}))
	must(r.Register("fail", func(_ string, _ config.SessionConfig, _, _ string) (runtime.Provider, error) {
		return runtime.NewFailFake(), nil
	}))
	must(r.Register("subprocess", func(_ string, _ config.SessionConfig, _, cityPath string) (runtime.Provider, error) {
		// Cut-over: the subprocess provider is served through the de-conflated
		// seams (runtime.NewProviderFromSeams), validated by the full Provider
		// conformance suite in TestSubprocessSeamConformance.
		if cityPath != "" {
			return sessionsubprocess.NewSeamBackedWithDir(providerStateDir("subprocess", cityPath)), nil
		}
		return sessionsubprocess.NewSeamBacked(), nil
	}))
	must(r.Register("acp", func(_ string, sc config.SessionConfig, _, cityPath string) (runtime.Provider, error) {
		cfg := sessionacp.Config{
			HandshakeTimeout:  sc.ACP.HandshakeTimeoutDuration(),
			NudgeBusyTimeout:  sc.ACP.NudgeBusyTimeoutDuration(),
			OutputBufferLines: sc.ACP.OutputBufferLinesOrDefault(),
		}
		if cityPath != "" {
			return sessionacp.NewSeamBackedWithDir(providerStateDir("acp", cityPath), cfg), nil
		}
		return sessionacp.NewSeamBacked(cfg), nil
	}))
	must(r.Register("t3bridge", func(_ string, _ config.SessionConfig, _, _ string) (runtime.Provider, error) {
		return sessiont3bridge.NewSeamBacked(), nil
	}))
	// "cloudflare" is no longer a builtin: it ships as the runtime-cloudflare
	// pack ([runtimes.cloudflare] → pc-runtime-cloudflare, RPP v0) and
	// resolves per city via runtimeRegistryForCity. A city without that pack
	// that selects session = "cloudflare" falls through to the rex fallback
	// (RUNTIME-SEL-006) — the delivery-independence boundary (RUNTIME-PLAN-004).
	//
	// herdr (https://herdr.dev): opt-in multiplexer backend. One shared herdr
	// session-server per city; one workspace per rig/town, one tab per agent.
	// Rex is the default; select "herdr" per-agent/city to pilot it. See
	// internal/runtime/herdr-provider-design.md.
	must(r.Register("herdr", func(_ string, sc config.SessionConfig, cityName, cityPath string) (runtime.Provider, error) {
		session := cityName
		if session == "" {
			session = "default"
		}
		return sessionherdr.New(session, providerStateDir("herdr", cityPath), cityPath, sc.SetupTimeoutDuration(), sc.SetupMaxTimeoutDuration()), nil
	}))
	// rex (https://www.superlogical.com/rex): the default runtime. One Rex
	// session per city, one tab per agent, on the user's running Rex server,
	// which the provider never starts or stops. rex registers both as an exact
	// name and as the fallback: the exact registration makes a pack-declared
	// runtime named "rex" a collision error instead of a silent shadow of the
	// default provider.
	rexFactory := func(_ string, sc config.SessionConfig, cityName, cityPath string) (runtime.Provider, error) {
		return sessionrex.New(sessionrex.Config{CityName: cityName, StateDir: providerStateDir("rex", cityPath), CityRoot: cityPath, SetupTimeout: sc.SetupTimeoutDuration(), SetupMaxTimeout: sc.SetupMaxTimeoutDuration()}), nil
	}
	must(r.Register("rex", rexFactory))
	// The legacy "exec:<path>/pc-session-t3" spelling still selects the native
	// t3bridge provider (resolveWorkerSpec rewrites it). Every other removed
	// runtime (tmux, k8s, hybrid, exec:, ssh:) is rejected by resolveWorkerSpec
	// before lookup, so it can never land on this fallback.
	r.SetFallback(rexFactory)
	return r
}

// validatePackRuntimeRegistrations fails city config loading when a pack
// declares a runtime ([runtimes.<name>] in pack.toml). Pack runtimes were
// served by the exec proxy, which drove an in-box tmux session and was removed
// with tmux; the error surfaces at composition instead of at first session
// construction and names Rex as the replacement.
//
// It also rejects removed session providers (tmux, k8s, hybrid, exec:, ssh:)
// selected at city level ([session] provider) or per agent (session = ...), so
// a stale config fails on load with a pointer to rex instead of at first start.
func validatePackRuntimeRegistrations(cfg *config.City) error {
	if cfg == nil {
		return nil
	}
	if err := validateNoRemovedRuntimes(cfg); err != nil {
		return err
	}
	if len(cfg.Runtimes) == 0 {
		return nil
	}
	names := make([]string, 0, len(cfg.Runtimes))
	for name := range cfg.Runtimes {
		names = append(names, name)
	}
	sort.Strings(names)
	rt := cfg.Runtimes[names[0]]
	return fmt.Errorf("pack %q: runtime %q: pack-declared runtimes are not supported (the exec proxy was removed with tmux); remove [runtimes.%s] and use [session] provider = \"rex\"", rt.PackName, names[0], names[0])
}

// validateNoRemovedRuntimes reports the first removed session provider the
// config selects, at city level or on an agent.
func validateNoRemovedRuntimes(cfg *config.City) error {
	if isRemovedRuntimeName(cfg.Session.Provider) {
		return fmt.Errorf("[session] provider: %w", errRuntimeRemoved(strings.TrimSpace(cfg.Session.Provider)))
	}
	for _, a := range cfg.Agents {
		if isRemovedRuntimeName(a.Session) {
			return fmt.Errorf("agent %q: session: %w", a.QualifiedName(), errRuntimeRemoved(strings.TrimSpace(a.Session)))
		}
	}
	return nil
}

// runtimeRegistryForCity returns the selection registry for one city. Pack
// runtimes are rejected at composition (validatePackRuntimeRegistrations), so
// every city shares the process-global builtins; a declared runtime that
// slipped past validation still fails here instead of reaching the fallback.
func runtimeRegistryForCity(cfg *config.City) (*registry.Registry, error) {
	if err := validatePackRuntimeRegistrations(cfg); err != nil {
		return nil, err
	}
	return runtimeRegistry, nil
}

// packRuntimeDeclarationChanged reports whether the pack-declared runtime
// backing a selection name differs between two configs. The exec proxy
// binds the declared command at construction time, so a config reload that
// changes (or adds/removes) the declaration behind an unchanged selection
// name must rebuild the provider — the same provider a cold start with the
// new config would construct. Attribution-only changes (the declaring pack
// renamed, same command and protocol) keep the provider.
func packRuntimeDeclarationChanged(oldCfg, newCfg *config.City, name string) bool {
	if oldCfg == nil || newCfg == nil {
		return false
	}
	oldRT, oldOK := oldCfg.Runtimes[name]
	newRT, newOK := newCfg.Runtimes[name]
	if oldOK != newOK {
		return true
	}
	return oldOK && (oldRT.Command != newRT.Command || oldRT.Protocol != newRT.Protocol)
}
