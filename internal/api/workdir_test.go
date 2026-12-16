package api

import (
	"path/filepath"
	"testing"

	"github.com/honki12345/plasma-city/internal/config"
)

func TestCanAttributeSessionUsesResolvedWorkDir(t *testing.T) {
	cityPath := t.TempDir()
	cfg := &config.City{
		Workspace: config.Workspace{Name: "gastown", Provider: "claude"},
		Rigs:      []config.Rig{{Name: "demo", Path: filepath.Join(cityPath, "repos", "demo")}},
		Agents: []config.Agent{
			{Name: "refinery", Dir: "demo", WorkDir: ".pc/worktrees/{{.Rig}}/refinery", MaxActiveSessions: intPtr(1)},
			{Name: "witness", Dir: "demo", WorkDir: ".pc/agents/{{.Rig}}/witness", MaxActiveSessions: intPtr(1)},
		},
	}

	if !canAttributeSession(cfg.Agents[0], "demo/refinery", cfg, cityPath) {
		t.Fatal("canAttributeSession() = false, want true for distinct workdirs")
	}
}

func TestCanAttributeSessionRejectsSharedRigRootWhenClaudePoolExists(t *testing.T) {
	cityPath := t.TempDir()
	rigRoot := filepath.Join(t.TempDir(), "demo-repo")
	cfg := &config.City{
		Workspace: config.Workspace{Provider: "claude"},
		Rigs:      []config.Rig{{Name: "demo", Path: rigRoot}},
		Agents: []config.Agent{
			{Name: "refinery", Dir: "demo", MaxActiveSessions: intPtr(1)},
			{Name: "polecat", Dir: "demo", MinActiveSessions: intPtr(0), MaxActiveSessions: intPtr(2)},
		},
	}

	if canAttributeSession(cfg.Agents[0], "demo/refinery", cfg, cityPath) {
		t.Fatal("canAttributeSession() = true, want false when Claude pool shares rig root")
	}
}

func TestCanAttributeSessionRejectsSharedPoolTemplateEvenWhenItMentionsAgentIdentity(t *testing.T) {
	cityPath := t.TempDir()
	cfg := &config.City{
		Workspace: config.Workspace{Provider: "claude"},
		Rigs:      []config.Rig{{Name: "demo", Path: filepath.Join(cityPath, "repos", "demo")}},
		Agents: []config.Agent{
			{Name: "refinery", Dir: "demo", WorkDir: ".pc/shared", MaxActiveSessions: intPtr(1)},
			{
				Name:              "polecat",
				Dir:               "demo",
				WorkDir:           `{{if .AgentBase}}.pc/shared{{end}}`,
				MinActiveSessions: intPtr(0), MaxActiveSessions: intPtr(2),
			},
		},
	}

	if canAttributeSession(cfg.Agents[0], "demo/refinery", cfg, cityPath) {
		t.Fatal("canAttributeSession() = true, want false when pooled template still resolves to a shared path")
	}
}

func TestCanAttributeSessionRejectsSharedSingleSlotPoolTemplate(t *testing.T) {
	cityPath := t.TempDir()
	cfg := &config.City{
		Workspace: config.Workspace{Provider: "claude"},
		Rigs:      []config.Rig{{Name: "demo", Path: filepath.Join(cityPath, "repos", "demo")}},
		Agents: []config.Agent{
			{Name: "observer", Dir: "demo", WorkDir: ".pc/shared/polecat", MaxActiveSessions: intPtr(1)},
			{
				Name:              "polecat",
				Dir:               "demo",
				WorkDir:           ".pc/shared/{{.AgentBase}}",
				MinActiveSessions: intPtr(0), MaxActiveSessions: intPtr(1),
			},
		},
	}

	if canAttributeSession(cfg.Agents[0], "demo/observer", cfg, cityPath) {
		t.Fatal("canAttributeSession() = true, want false when a single-slot pool shares the observed workdir")
	}
}

func TestResolveSessionTemplateUsesConfiguredWorkDir(t *testing.T) {
	state := newFakeState(t)
	state.cfg.Agents[0].WorkDir = ".pc/worktrees/{{.Rig}}/{{.AgentBase}}"
	srv := New(state)

	_, workDir, _, _, err := srv.resolveSessionTemplate("myrig/worker")
	if err != nil {
		t.Fatalf("resolveSessionTemplate: %v", err)
	}

	want := filepath.Join(state.cityPath, ".pc", "worktrees", "myrig", "worker")
	if workDir != want {
		t.Fatalf("resolveSessionTemplate() workDir = %q, want %q", workDir, want)
	}
}

func TestResolveSessionTemplateUsesCityNameFallbackForWorkDirTemplates(t *testing.T) {
	state := newFakeState(t)
	state.cfg.Workspace.Name = ""
	state.cfg.Agents[0].WorkDir = ".pc/agents/{{.CityName}}/{{.AgentBase}}"
	srv := New(state)

	_, workDir, _, _, err := srv.resolveSessionTemplate("myrig/worker")
	if err != nil {
		t.Fatalf("resolveSessionTemplate: %v", err)
	}

	want := filepath.Join(state.cityPath, ".pc", "agents", filepath.Base(state.cityPath), "worker")
	if workDir != want {
		t.Fatalf("resolveSessionTemplate() workDir = %q, want %q", workDir, want)
	}
}

func TestResolveSessionTemplateUsesQualifiedNameForWorkDirTemplates(t *testing.T) {
	state := newFakeState(t)
	state.cfg.Agents[0].WorkDir = ".pc/worktrees/{{.Agent}}"
	srv := New(state)

	_, workDir, _, _, err := srv.resolveSessionTemplate("myrig/worker")
	if err != nil {
		t.Fatalf("resolveSessionTemplate: %v", err)
	}

	want := filepath.Join(state.cityPath, ".pc", "worktrees", "myrig", "worker")
	if workDir != want {
		t.Fatalf("resolveSessionTemplate() workDir = %q, want %q", workDir, want)
	}
}
