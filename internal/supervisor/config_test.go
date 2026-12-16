package supervisor

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestLoadConfigMissing(t *testing.T) {
	cfg, err := LoadConfig("/nonexistent/supervisor.toml")
	if err != nil {
		t.Fatal(err)
	}
	// Defaults should apply.
	if cfg.Supervisor.PortOrDefault() != 8373 {
		t.Errorf("expected default port 8373, got %d", cfg.Supervisor.PortOrDefault())
	}
	if cfg.Supervisor.BindOrDefault() != "127.0.0.1" {
		t.Errorf("expected default bind 127.0.0.1, got %s", cfg.Supervisor.BindOrDefault())
	}
	if cfg.Supervisor.PatrolIntervalDuration() != 10*time.Second {
		t.Errorf("expected default patrol 10s, got %v", cfg.Supervisor.PatrolIntervalDuration())
	}
}

func TestLoadConfigSeedsIsolatedGCHomeConfig(t *testing.T) {
	gcHome := t.TempDir()
	t.Setenv("PC_HOME", gcHome)

	path := ConfigPath()
	cfg, err := LoadConfig(path)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Supervisor.Port <= 0 {
		t.Fatalf("expected seeded supervisor port, got %d", cfg.Supervisor.Port)
	}
	if cfg.Supervisor.Port == 8373 {
		t.Fatalf("expected isolated PC_HOME to avoid global default port 8373")
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(data), "port = ") {
		t.Fatalf("seeded config missing port stanza:\n%s", string(data))
	}

	reloaded, err := LoadConfig(path)
	if err != nil {
		t.Fatal(err)
	}
	if reloaded.Supervisor.Port != cfg.Supervisor.Port {
		t.Fatalf("reloaded supervisor port = %d, want %d", reloaded.Supervisor.Port, cfg.Supervisor.Port)
	}
}

func TestShouldSeedIsolatedSupervisorConfigFalseForCanonicalDefaultUnderSymlinkedHome(t *testing.T) {
	setProgramName(t, "pc")

	root := t.TempDir()
	realHome := filepath.Join(root, "real-home")
	if err := os.MkdirAll(realHome, 0o755); err != nil {
		t.Fatal(err)
	}
	linkHome := filepath.Join(root, "home-link")
	if err := os.Symlink(realHome, linkHome); err != nil {
		t.Skip("symlinks not supported")
	}

	t.Setenv("HOME", linkHome)
	t.Setenv("PC_HOME", filepath.Join(realHome, ".pc"))
	t.Setenv("PC_ISOLATED", "")
	if shouldSeedIsolatedSupervisorConfig(ConfigPath()) {
		t.Fatal("shouldSeedIsolatedSupervisorConfig() = true, want false for canonical default PC_HOME under symlinked HOME")
	}
}

func TestShouldSeedIsolatedSupervisorConfigFalseForNonTestBinaryWithoutGCIsolated(t *testing.T) {
	setProgramName(t, "pc")

	t.Setenv("PC_ISOLATED", "")
	t.Setenv("PC_HOME", filepath.Join(t.TempDir(), ".pc"))

	if shouldSeedIsolatedSupervisorConfig(ConfigPath()) {
		t.Fatal("shouldSeedIsolatedSupervisorConfig() = true, want false for non-test binary without PC_ISOLATED=1")
	}
}

func TestShouldSeedIsolatedSupervisorConfigTrueForNonTestBinaryWithGCIsolated(t *testing.T) {
	setProgramName(t, "pc")

	t.Setenv("PC_ISOLATED", "1")
	t.Setenv("PC_HOME", filepath.Join(t.TempDir(), ".pc"))

	if !shouldSeedIsolatedSupervisorConfig(ConfigPath()) {
		t.Fatal("shouldSeedIsolatedSupervisorConfig() = false, want true for non-test binary with PC_ISOLATED=1")
	}
}

func setProgramName(t *testing.T, name string) {
	t.Helper()
	// Bazel test binaries are detected via TEST_SRCDIR rather than the
	// program name; clear it so non-test-binary simulations hold there too.
	t.Setenv("TEST_SRCDIR", "")
	oldArgs := os.Args
	os.Args = append([]string{name}, oldArgs[1:]...)
	t.Cleanup(func() {
		os.Args = oldArgs
	})
}

func TestLoadConfigExplicit(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "supervisor.toml")
	if err := os.WriteFile(path, []byte(`
[supervisor]
port = 9090
bind = "0.0.0.0"
patrol_interval = "5s"
allowed_hosts = ["city-admin.local", "192.168.1.58"]

[publication]
provider = "hosted"
tenant_slug = "acme"
public_base_domain = "apps.example.com"

[publication.tenant_auth]
policy_ref = "platform-sso"
`), 0o644); err != nil {
		t.Fatal(err)
	}

	cfg, err := LoadConfig(path)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Supervisor.PortOrDefault() != 9090 {
		t.Errorf("expected port 9090, got %d", cfg.Supervisor.PortOrDefault())
	}
	if cfg.Supervisor.BindOrDefault() != "0.0.0.0" {
		t.Errorf("expected bind 0.0.0.0, got %s", cfg.Supervisor.BindOrDefault())
	}
	if cfg.Supervisor.PatrolIntervalDuration() != 5*time.Second {
		t.Errorf("expected patrol 5s, got %v", cfg.Supervisor.PatrolIntervalDuration())
	}
	if got := cfg.Supervisor.AllowedHosts; len(got) != 2 || got[0] != "city-admin.local" || got[1] != "192.168.1.58" {
		t.Errorf("Supervisor.AllowedHosts = %#v, want city-admin.local and 192.168.1.58", got)
	}
	if cfg.Publication.ProviderOrDefault() != "hosted" {
		t.Errorf("Publication.ProviderOrDefault() = %q, want hosted", cfg.Publication.ProviderOrDefault())
	}
	if cfg.Publication.TenantSlugOrDefault() != "acme" {
		t.Errorf("Publication.TenantSlugOrDefault() = %q, want acme", cfg.Publication.TenantSlugOrDefault())
	}
	if cfg.Publication.BaseDomainForVisibility("public") != "apps.example.com" {
		t.Errorf("Publication.BaseDomainForVisibility(public) = %q, want apps.example.com", cfg.Publication.BaseDomainForVisibility("public"))
	}
	if cfg.Publication.TenantAuth.PolicyRef != "platform-sso" {
		t.Errorf("Publication.TenantAuth.PolicyRef = %q, want platform-sso", cfg.Publication.TenantAuth.PolicyRef)
	}
}

func TestLoadConfigEventExportCities(t *testing.T) {
	tests := []struct {
		name     string
		contents string
		wantNil  bool
		want     []string
	}{
		{
			name: "omitted preserves all-city default",
			contents: `
[events.export]
endpoint = "https://example.invalid/ingest"
`,
			wantNil: true,
		},
		{
			name: "explicit empty is retained",
			contents: `
[events.export]
endpoint = "https://example.invalid/ingest"
cities = []
`,
			want: []string{},
		},
		{
			name: "configured names retain exact spelling and order",
			contents: `
[events.export]
endpoint = "https://example.invalid/ingest"
cities = ["north", " south "]
`,
			want: []string{"north", " south "},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "supervisor.toml")
			if err := os.WriteFile(path, []byte(tt.contents), 0o644); err != nil {
				t.Fatal(err)
			}

			cfg, err := LoadConfig(path)
			if err != nil {
				t.Fatal(err)
			}
			if (cfg.Events.Export.Cities == nil) != tt.wantNil {
				t.Fatalf("Cities nil = %t, want %t", cfg.Events.Export.Cities == nil, tt.wantNil)
			}
			if got := cfg.Events.Export.Cities; !slices.Equal(got, tt.want) {
				t.Fatalf("Cities = %#v, want %#v", got, tt.want)
			}
		})
	}
}

func TestDefaultHomeWithEnv(t *testing.T) {
	t.Setenv("PC_HOME", "/custom/pc")
	if got := DefaultHome(); got != "/custom/pc" {
		t.Errorf("expected /custom/pc, got %s", got)
	}
}

func TestDefaultHomeCanonicalizesSymlinkOverride(t *testing.T) {
	homeDir := t.TempDir()
	canonicalHome := filepath.Join(homeDir, "canonical-pc")
	if err := os.MkdirAll(canonicalHome, 0o755); err != nil {
		t.Fatal(err)
	}
	symlinkHome := filepath.Join(homeDir, "pc-link")
	if err := os.Symlink(canonicalHome, symlinkHome); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PC_HOME", symlinkHome)
	if got := DefaultHome(); got != canonicalHome {
		t.Fatalf("DefaultHome() = %q, want canonical %q", got, canonicalHome)
	}
}

func TestDefaultHomeCanonicalizesRelativeOverride(t *testing.T) {
	homeDir := t.TempDir()
	canonicalHome := filepath.Join(homeDir, "relative-pc")
	if err := os.MkdirAll(canonicalHome, 0o755); err != nil {
		t.Fatal(err)
	}
	wd, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chdir(homeDir); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := os.Chdir(wd); err != nil {
			t.Fatalf("restore cwd: %v", err)
		}
	})
	t.Setenv("PC_HOME", "relative-pc")
	if got := DefaultHome(); got != canonicalHome {
		t.Fatalf("DefaultHome() = %q, want canonical %q", got, canonicalHome)
	}
}

func TestRuntimeDirWithXDG(t *testing.T) {
	t.Setenv("XDG_RUNTIME_DIR", "/run/user/1000")
	if got := RuntimeDir(); got != "/run/user/1000/pc" {
		t.Errorf("expected /run/user/1000/pc, got %s", got)
	}
}

func TestRuntimeDirUsesIsolatedGCHomeWhenOverrideDiffersFromDefault(t *testing.T) {
	homeDir := t.TempDir()
	gcHome := filepath.Join(t.TempDir(), "isolated-home")
	t.Setenv("HOME", homeDir)
	t.Setenv("PC_HOME", gcHome)
	t.Setenv("XDG_RUNTIME_DIR", "/run/user/1000")
	if got := RuntimeDir(); got != gcHome {
		t.Fatalf("RuntimeDir() = %q, want isolated PC_HOME %q", got, gcHome)
	}
}

func TestRuntimeDirUsesXDGWhenGCHomeMatchesDefaultHome(t *testing.T) {
	homeDir := t.TempDir()
	t.Setenv("HOME", homeDir)
	t.Setenv("PC_HOME", filepath.Join(homeDir, ".pc"))
	t.Setenv("XDG_RUNTIME_DIR", "/run/user/1000")
	if got := RuntimeDir(); got != "/run/user/1000/pc" {
		t.Fatalf("RuntimeDir() = %q, want /run/user/1000/pc", got)
	}
}

func TestUsesIsolatedGCHomeOverride(t *testing.T) {
	homeDir := t.TempDir()
	t.Setenv("HOME", homeDir)
	t.Setenv("PC_HOME", filepath.Join(t.TempDir(), "isolated-home"))
	if !UsesIsolatedGCHomeOverride() {
		t.Fatal("UsesIsolatedGCHomeOverride() = false, want true")
	}
}

func TestUsesIsolatedGCHomeOverrideFalseForDefaultHome(t *testing.T) {
	homeDir := t.TempDir()
	t.Setenv("HOME", homeDir)
	t.Setenv("PC_HOME", filepath.Join(homeDir, ".pc"))
	if UsesIsolatedGCHomeOverride() {
		t.Fatal("UsesIsolatedGCHomeOverride() = true, want false")
	}
}

func TestUsesIsolatedGCHomeOverrideFalseForSymlinkedDefaultHome(t *testing.T) {
	homeDir := t.TempDir()
	defaultHome := filepath.Join(homeDir, ".pc")
	if err := os.MkdirAll(defaultHome, 0o755); err != nil {
		t.Fatal(err)
	}
	symlinkHome := filepath.Join(homeDir, "default-home-link")
	if err := os.Symlink(defaultHome, symlinkHome); err != nil {
		t.Fatal(err)
	}
	t.Setenv("HOME", homeDir)
	t.Setenv("PC_HOME", symlinkHome)
	if UsesIsolatedGCHomeOverride() {
		t.Fatal("UsesIsolatedGCHomeOverride() = true, want false for symlinked default home")
	}
}

func TestUsesIsolatedGCHomeOverrideFalseForRelativeDefaultHome(t *testing.T) {
	homeDir := t.TempDir()
	defaultHome := filepath.Join(homeDir, ".pc")
	if err := os.MkdirAll(defaultHome, 0o755); err != nil {
		t.Fatal(err)
	}
	wd, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chdir(homeDir); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := os.Chdir(wd); err != nil {
			t.Fatalf("restore cwd: %v", err)
		}
	})
	t.Setenv("HOME", homeDir)
	t.Setenv("PC_HOME", ".pc")
	if UsesIsolatedGCHomeOverride() {
		t.Fatal("UsesIsolatedGCHomeOverride() = true, want false for relative default home")
	}
}

func TestRuntimeDirFallback(t *testing.T) {
	t.Setenv("XDG_RUNTIME_DIR", "")
	t.Setenv("PC_HOME", t.TempDir())
	got := RuntimeDir()
	expected := DefaultHome()
	if got != expected {
		t.Errorf("expected %s, got %s", expected, got)
	}
}

func TestPublicationsPath(t *testing.T) {
	t.Setenv("PC_HOME", "/custom/pc")
	if got := PublicationsPath("/tmp/demo-city"); got != "/tmp/demo-city/.pc/supervisor/publications.json" {
		t.Errorf("PublicationsPath(city) = %q, want /tmp/demo-city/.pc/supervisor/publications.json", got)
	}
	if got := PublicationsPath(""); got != "/custom/pc/supervisor/publications.json" {
		t.Errorf("PublicationsPath(\"\") = %q, want /custom/pc/supervisor/publications.json", got)
	}
}

func TestDefaultHomePanicsWithoutGCHome(t *testing.T) {
	// Verify the test guard fires when PC_HOME is unset in a test binary.
	t.Setenv("PC_HOME", "")
	defer func() {
		r := recover()
		if r == nil {
			t.Fatal("expected panic when PC_HOME is unset in test binary")
		}
		msg, ok := r.(string)
		if !ok || !strings.Contains(msg, "PC_HOME must be set during tests") {
			t.Fatalf("unexpected panic message: %v", r)
		}
	}()
	DefaultHome()
}

func TestRegistryRegisterPanicsOnHostPath(t *testing.T) {
	// Verify the registry guard fires when path points to real ~/.gc.
	home, err := os.UserHomeDir()
	if err != nil {
		t.Skip("cannot determine home dir")
	}
	hostRegistry := filepath.Join(home, ".pc", "cities.toml")
	reg := NewRegistry(hostRegistry)
	defer func() {
		r := recover()
		if r == nil {
			t.Fatal("expected panic when writing to host registry in test")
		}
		msg, ok := r.(string)
		if !ok || !strings.Contains(msg, "refusing to write to host registry") {
			t.Fatalf("unexpected panic message: %v", r)
		}
	}()
	_ = reg.Register(t.TempDir(), "test-city")
}
