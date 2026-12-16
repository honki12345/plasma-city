package config

import (
	"errors"
	"strings"
	"testing"

	"github.com/honki12345/plasma-city/internal/fsys"
)

// ZCode was removed. Every way a city can still name it — a provider table, a
// base chain, the launcher command, or an agent/workspace/agent_defaults
// provider reference — must fail config load with "not supported", not the
// generic unknown-provider or missing-catalog message.
func TestLoadRejectsRemovedZCodeProvider(t *testing.T) {
	cases := []struct {
		name  string
		toml  string
		where string
	}{
		{
			name: "provider table",
			toml: `
[workspace]
name = "test"

[providers.zcode]
base = "builtin:zcode"

[[agent]]
name = "mayor"
provider = "zcode"
`,
			where: "[providers.zcode]",
		},
		{
			name: "custom alias based on zcode",
			toml: `
[workspace]
name = "test"

[providers.glm]
base = "builtin:zcode"

[[agent]]
name = "mayor"
provider = "glm"
`,
			where: "[providers.glm] base",
		},
		{
			name: "custom provider running the old launcher",
			toml: `
[workspace]
name = "test"

[providers.glm]
command = "zcode-repl"

[[agent]]
name = "mayor"
provider = "glm"
`,
			where: "[providers.glm] command",
		},
		{
			name: "agent provider",
			toml: `
[workspace]
name = "test"

[[agent]]
name = "mayor"
provider = "zcode"
`,
			where: `agent "mayor" provider`,
		},
		{
			name: "workspace provider",
			toml: `
[workspace]
name = "test"
provider = "zcode"

[[agent]]
name = "mayor"
`,
			where: "workspace.provider",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			fs := fsys.NewFake()
			fs.Files["/city/city.toml"] = []byte(tc.toml)
			_, _, err := LoadWithIncludes(fs, "/city/city.toml")
			if err == nil {
				t.Fatal("LoadWithIncludes succeeded, want a not-supported error for zcode")
			}
			var removed *ErrRemovedProvider
			if !errors.As(err, &removed) {
				t.Fatalf("error = %v, want *ErrRemovedProvider", err)
			}
			for _, want := range []string{`provider "zcode" is not supported`, "removed from Plasma City", tc.where} {
				if !strings.Contains(err.Error(), want) {
					t.Fatalf("error %q missing %q", err, want)
				}
			}
		})
	}
}

func TestZCodeIsNotABuiltinProvider(t *testing.T) {
	if _, ok := BuiltinProviders()["zcode"]; ok {
		t.Fatal("BuiltinProviders() still lists zcode")
	}
	for _, name := range BuiltinProviderOrder() {
		if name == "zcode" {
			t.Fatal("BuiltinProviderOrder() still lists zcode")
		}
	}
	if RemovedProviderReason("zcode") == "" {
		t.Fatal(`RemovedProviderReason("zcode") is empty`)
	}
}
