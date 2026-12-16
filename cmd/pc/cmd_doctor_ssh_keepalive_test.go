package main

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/honki12345/plasma-city/internal/config"
)

func TestBuildDoctorChecksRegistersRigSSHKeepalive(t *testing.T) {
	cityDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(cityDir, "city.toml"), []byte("[workspace]\nname = \"demo\"\n"), 0o644); err != nil {
		t.Fatalf("write city.toml: %v", err)
	}
	t.Setenv("PC_DOLT", "skip")
	cfg := &config.City{
		Workspace: config.Workspace{Name: "demo"},
		Rigs:      []config.Rig{{Name: "plasmacity", Path: cityDir, Prefix: "ga"}},
	}

	names := doctorCheckNames(buildDoctorChecks(cityDir, cfg, nil, buildDoctorChecksOpts{
		ControllerRunning:    false,
		SkipCityDoltCheck:    true,
		SkipManagedDoltCheck: true,
		SkipRigDoltChecks:    true,
	}))
	if doctorCheckIndex(names, "rig:plasmacity:ssh-keepalive") < 0 {
		t.Fatalf("rig:plasmacity:ssh-keepalive missing; names=%v", names)
	}
}
