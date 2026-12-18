package main

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/honki12345/plasma-city/internal/config"
	"github.com/honki12345/plasma-city/internal/configedit"
	"github.com/honki12345/plasma-city/internal/events"
	"github.com/honki12345/plasma-city/internal/fsys"
	"github.com/honki12345/plasma-city/internal/runtime"
)

// TestControllerStateSetAgentModel covers the dashboard 「담당별 모델」 write
// path: the model lands on the agent's [[patches.agent]] block (comments kept),
// the published config carries it, and the controller is poked to reconcile.
func TestControllerStateSetAgentModel(t *testing.T) {
	t.Setenv("PC_BEADS", "file")

	cityDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(cityDir, "pack.toml"), []byte("[pack]\nname = \"city1\"\nschema = 2\n"), 0o644); err != nil {
		t.Fatalf("write pack.toml: %v", err)
	}
	agentDir := filepath.Join(cityDir, "agents", "worker")
	if err := os.MkdirAll(agentDir, 0o755); err != nil {
		t.Fatalf("mkdir agent dir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(agentDir, "prompt.template.md"), []byte("You are the worker.\n"), 0o644); err != nil {
		t.Fatalf("write prompt template: %v", err)
	}
	original := "[workspace]\nname = \"city1\"\nprovider = \"claude\"  # 일꾼 공급자\n\n[providers.claude]\nbase = \"builtin:claude\"\n"
	tomlPath := filepath.Join(cityDir, "city.toml")
	if err := os.WriteFile(tomlPath, []byte(original), 0o644); err != nil {
		t.Fatalf("write city.toml: %v", err)
	}

	cs := newControllerState(context.Background(), &config.City{
		Workspace: config.Workspace{Name: "city1"},
	}, runtime.NewFake(), events.NewFake(), "city1", cityDir)
	cs.editor = configedit.NewEditor(fsys.OSFS{}, tomlPath)
	cs.pokeCh = make(chan struct{}, 1)
	cs.configDirty = &atomic.Bool{}

	if err := cs.SetAgentModel("worker", "claude-sonnet-5-5"); err != nil {
		t.Fatalf("SetAgentModel: %v", err)
	}

	data, err := os.ReadFile(tomlPath)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(string(data), original) || !strings.Contains(string(data), "option_defaults = { model = \"claude-sonnet-5-5\" }") {
		t.Fatalf("city.toml = %q", data)
	}
	var got string
	for _, a := range cs.Config().Agents {
		if a.Name == "worker" {
			got = a.OptionDefaults["model"]
		}
	}
	if got != "claude-sonnet-5-5" {
		t.Fatalf("published worker model = %q, want claude-sonnet-5-5", got)
	}
	select {
	case <-cs.pokeCh:
	default:
		t.Fatal("SetAgentModel did not poke the controller")
	}
}
