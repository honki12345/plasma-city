package main

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/honki12345/plasma-city/internal/config"
	"github.com/honki12345/plasma-city/internal/runtime"
)

// assertProviderPkg verifies sp is a provider from the given package (e.g.
// "rex", "subprocess", "t3bridge"), robust to the seam-backed cut-over
// wrapper, which shares the package but changes the concrete type from
// *Provider to *seamBackedProvider.
func assertProviderPkg(t *testing.T, sp any, pkg string) {
	t.Helper()
	if got := fmt.Sprintf("%T", sp); !strings.HasPrefix(got, "*"+pkg+".") {
		t.Fatalf("provider type = %s, want a *%s.* provider", got, pkg)
	}
}

// TestResolveWorkerSpec_RuntimeAxisSelects proves selection flows through the
// WorkerSpec atom + the Resolver: the Runtime axis picks the provider,
// including the legacy t3bridge exec spelling and the rex fallback.
func TestResolveWorkerSpec_RuntimeAxisSelects(t *testing.T) {
	cases := []struct{ runtimeAxis, pkg string }{
		{"subprocess", "subprocess"},
		{"rex", "rex"},
		{"herdr", "herdr"},
		{"t3bridge", "t3bridge"},
		{"exec:/usr/local/bin/pc-session-t3", "t3bridge"},
		{"", "rex"},                         // default
		{"definitely-not-a-runtime", "rex"}, // documented fallback
	}
	for _, c := range cases {
		sp, err := resolveWorkerSpec(nil, runtime.WorkerSpec{Runtime: c.runtimeAxis}, config.SessionConfig{}, "city", t.TempDir())
		if err != nil {
			t.Fatalf("resolveWorkerSpec(Runtime=%q): %v", c.runtimeAxis, err)
		}
		assertProviderPkg(t, sp, c.pkg)
	}
}

// builtinRuntimeNames is the selection-name contract documented in
// internal/runtime/REQUIREMENTS.md (RUNTIME-SEL-002).
var builtinRuntimeNames = []string{
	"fake", "fail", "subprocess", "acp", "t3bridge", "herdr", "rex",
}

func TestRuntimeRegistryRegistersAllBuiltinNames(t *testing.T) {
	r := buildRuntimeRegistry()
	for _, name := range builtinRuntimeNames {
		if !r.Has(name) {
			t.Errorf("builtin runtime %q not registered", name)
		}
	}
	for _, name := range removedRuntimeNames {
		if r.Has(name) {
			t.Errorf("removed runtime %q must not be registered", name)
		}
	}
}

func TestCloudflareIsNoLongerABuiltin(t *testing.T) {
	// cloudflare moved out of the builtins. The name is unregistered and
	// falls through to the rex fallback (RUNTIME-SEL-006).
	if runtimeRegistry.Has("cloudflare") {
		t.Fatal("cloudflare must not be a builtin runtime")
	}
	sp, err := newSessionProviderForCityByName(nil, "cloudflare", config.SessionConfig{}, "city", t.TempDir())
	if err != nil {
		t.Fatalf("newSessionProviderForCityByName(cloudflare): %v", err)
	}
	assertProviderPkg(t, sp, "rex")
}

func TestNewSessionProviderForCityByName_UnknownNameFallsBackToRex(t *testing.T) {
	sp, err := newSessionProviderForCityByName(nil, "definitely-not-a-runtime", config.SessionConfig{}, "city", t.TempDir())
	if err != nil {
		t.Fatalf("newSessionProviderForCityByName(unknown): %v", err)
	}
	assertProviderPkg(t, sp, "rex")
}

// TestNewSessionProviderForCityByName_RemovedRuntimesFailWithRexPointer pins
// the tmux removal: every removed selection fails loudly and names rex, never
// silently landing on the fallback.
func TestNewSessionProviderForCityByName_RemovedRuntimesFailWithRexPointer(t *testing.T) {
	for _, name := range []string{"tmux", "k8s", "hybrid", "exec:/usr/local/bin/pc-session-screen", "ssh:gcagent@host:2222", " tmux "} {
		sp, err := newSessionProviderForCityByName(nil, name, config.SessionConfig{}, "city", t.TempDir())
		if err == nil {
			t.Errorf("newSessionProviderForCityByName(%q) = %T, want removed-runtime error", name, sp)
			continue
		}
		for _, want := range []string{"not supported", "rex"} {
			if !strings.Contains(err.Error(), want) {
				t.Errorf("newSessionProviderForCityByName(%q) error %q should mention %q", name, err, want)
			}
		}
	}
}

func TestValidatePackRuntimeRegistrations_RejectsRemovedSessionProviders(t *testing.T) {
	cases := []struct {
		name string
		cfg  *config.City
	}{
		{"city tmux", &config.City{Session: config.SessionConfig{Provider: "tmux"}}},
		{"city k8s", &config.City{Session: config.SessionConfig{Provider: "k8s"}}},
		{"city exec", &config.City{Session: config.SessionConfig{Provider: "exec:/bin/x"}}},
		{"agent tmux", &config.City{Agents: []config.Agent{{Name: "mayor", Session: "tmux"}}}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := validatePackRuntimeRegistrations(tc.cfg)
			if err == nil || !strings.Contains(err.Error(), "rex") {
				t.Fatalf("validatePackRuntimeRegistrations() = %v, want removed-runtime error naming rex", err)
			}
		})
	}
	for _, ok := range []*config.City{nil, {}, {Session: config.SessionConfig{Provider: "rex"}}, {Agents: []config.Agent{{Name: "a", Session: "acp"}}}, {Session: config.SessionConfig{Provider: "exec:/opt/pc-session-t3"}}} {
		if err := validatePackRuntimeRegistrations(ok); err != nil {
			t.Errorf("validatePackRuntimeRegistrations(%+v) = %v, want nil", ok, err)
		}
	}
}

func TestRuntimeRegistryForCity_PackRuntimeIsRejected(t *testing.T) {
	cfg := &config.City{Runtimes: map[string]config.DiscoveredRuntime{
		"cloudpack": {Name: "cloudpack", Command: "/bin/true", PackName: "cloud"},
	}}
	_, err := runtimeRegistryForCity(cfg)
	if err == nil {
		t.Fatal("pack-declared runtimes must be rejected (the exec proxy was removed with tmux)")
	}
	for _, want := range []string{"cloudpack", "cloud", "rex"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("error %q should mention %q", err, want)
		}
	}
}

func TestRuntimeRegistryForCity_NoPackRuntimesSharesBuiltinRegistry(t *testing.T) {
	reg, err := runtimeRegistryForCity(nil)
	if err != nil {
		t.Fatalf("runtimeRegistryForCity(nil): %v", err)
	}
	if reg != runtimeRegistry {
		t.Error("nil config should reuse the builtin registry, not clone")
	}
	reg, err = runtimeRegistryForCity(&config.City{})
	if err != nil {
		t.Fatalf("runtimeRegistryForCity(empty): %v", err)
	}
	if reg != runtimeRegistry {
		t.Error("config without runtimes should reuse the builtin registry")
	}
}

func writeRuntimeCityFixture(t *testing.T, runtimeName string) string {
	t.Helper()
	cityDir := t.TempDir()
	packDir := filepath.Join(cityDir, "packs", "rtpack")
	if err := os.MkdirAll(packDir, 0o755); err != nil {
		t.Fatal(err)
	}
	packToml := fmt.Sprintf(`
[pack]
name = "rtpack"
schema = 1

[runtimes.%s]
command = "scripts/provider.sh"
`, runtimeName)
	if err := os.WriteFile(filepath.Join(packDir, "pack.toml"), []byte(packToml), 0o644); err != nil {
		t.Fatal(err)
	}
	cityToml := `
[workspace]
name = "demo"

[imports.rtpack]
source = "packs/rtpack"
`
	if err := os.WriteFile(filepath.Join(cityDir, "city.toml"), []byte(cityToml), 0o644); err != nil {
		t.Fatal(err)
	}
	return cityDir
}

func TestLoadCityConfig_PackRuntimeFailsLoad(t *testing.T) {
	cityDir := writeRuntimeCityFixture(t, "cloudpack")
	_, err := loadCityConfig(cityDir, io.Discard)
	if err == nil {
		t.Fatal("a pack-declared runtime must fail city composition, not first session construction")
	}
	for _, want := range []string{"cloudpack", "rtpack", "rex"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("load error %q should mention %q", err, want)
		}
	}
}

func TestTryReloadConfig_PackRuntimeFails(t *testing.T) {
	// The controller's hot-reload loader must enforce the same validation as
	// every other city config loader, or `pc reload` adopts a config every
	// later CLI invocation rejects.
	cityDir := writeRuntimeCityFixture(t, "cloudpack")
	_, err := tryReloadConfig(filepath.Join(cityDir, "city.toml"), "demo", cityDir)
	if err == nil {
		t.Fatal("reload of a config with a pack runtime must fail like loadCityConfig does")
	}
	for _, want := range []string{"cloudpack", "rtpack"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("reload error %q should mention %q", err, want)
		}
	}
}

func TestPackRuntimeDeclarationChanged(t *testing.T) {
	withRT := func(rt config.DiscoveredRuntime) *config.City {
		return &config.City{Runtimes: map[string]config.DiscoveredRuntime{"rt": rt}}
	}
	declared := config.DiscoveredRuntime{Name: "rt", Command: "/p/a.sh", PackName: "alpha"}
	cases := []struct {
		name           string
		oldCfg, newCfg *config.City
		want           bool
	}{
		{"nil configs", nil, nil, false},
		{"not declared in either", &config.City{}, &config.City{}, false},
		{"builtin name untouched by pack runtimes", &config.City{}, &config.City{}, false},
		{"declaration added", &config.City{}, withRT(declared), true},
		{"declaration removed", withRT(declared), &config.City{}, true},
		{"command changed", withRT(declared), withRT(config.DiscoveredRuntime{Name: "rt", Command: "/p/b.sh", PackName: "alpha"}), true},
		{"protocol changed", withRT(declared), withRT(config.DiscoveredRuntime{Name: "rt", Command: "/p/a.sh", PackName: "alpha", Protocol: 1}), true},
		{"identical declaration", withRT(declared), withRT(declared), false},
		{"attribution-only change keeps provider", withRT(declared), withRT(config.DiscoveredRuntime{Name: "rt", Command: "/p/a.sh", PackName: "renamed"}), false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := packRuntimeDeclarationChanged(tc.oldCfg, tc.newCfg, "rt"); got != tc.want {
				t.Errorf("packRuntimeDeclarationChanged = %v, want %v", got, tc.want)
			}
		})
	}
}
