package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestBdRuntimeEnvDoesNotTreatCityEnvPasswordAsCanonicalAuth(t *testing.T) {
	t.Setenv("PC_BEADS", "bd")
	t.Setenv("PC_DOLT_PASSWORD", "")
	t.Setenv("BEADS_DOLT_PASSWORD", "")

	cityPath := t.TempDir()
	if err := os.MkdirAll(filepath.Join(cityPath, ".pc"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(cityPath, ".beads"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(cityPath, "city.toml"), []byte(`
[workspace.env]
PC_DOLT_PASSWORD = "secret_from_toml"
BEADS_DOLT_PASSWORD = "beads_secret_from_toml"
`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(cityPath, ".beads", "config.yaml"), []byte(`
issue_prefix: gc
pc.endpoint_origin: city_canonical
pc.endpoint_status: verified
dolt.host: ext-db.example.com
dolt.port: 3307
dolt.user: agent
`), 0o644); err != nil {
		t.Fatal(err)
	}

	env, err := bdRuntimeEnvWithError(cityPath)
	if err != nil {
		t.Fatalf("bdRuntimeEnvWithError() error = %v", err)
	}
	if got := env["PC_DOLT_PASSWORD"]; got != "" {
		t.Fatalf("PC_DOLT_PASSWORD = %q, want empty when only city.toml workspace env supplies auth", got)
	}
	if got := env["BEADS_DOLT_PASSWORD"]; got != "" {
		t.Fatalf("BEADS_DOLT_PASSWORD = %q, want empty when only city.toml workspace env supplies auth", got)
	}
}
