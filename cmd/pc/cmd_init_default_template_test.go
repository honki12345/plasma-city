package main

import (
	"bytes"
	"io"
	"path/filepath"
	"strings"
	"testing"

	"github.com/honki12345/plasma-city/internal/config"
	"github.com/honki12345/plasma-city/internal/fsys"
)

func TestDefaultWizardConfigUsesMinimalTemplate(t *testing.T) {
	wiz := defaultWizardConfig()
	if wiz.configName != "minimal" {
		t.Fatalf("defaultWizardConfig().configName = %q, want minimal", wiz.configName)
	}
}

func TestNormalizeInitTemplateDefaultUsesMinimal(t *testing.T) {
	got, err := normalizeInitTemplate("", false)
	if err != nil {
		t.Fatalf("normalizeInitTemplate(empty, false): %v", err)
	}
	if got != "minimal" {
		t.Fatalf("normalizeInitTemplate(empty, false) = %q, want minimal", got)
	}
}

func TestInitWizardConfigProviderFlagDefaultsToMinimal(t *testing.T) {
	wiz, err := initWizardConfig("codex", "", false)
	if err != nil {
		t.Fatalf("initWizardConfig: %v", err)
	}
	if wiz.configName != "minimal" {
		t.Fatalf("initWizardConfig provider default configName = %q, want minimal", wiz.configName)
	}
	if wiz.defaultProvider != "codex" {
		t.Fatalf("initWizardConfig defaultProvider = %q, want codex", wiz.defaultProvider)
	}
}

func TestRunWizardBlankTemplateChoiceUsesMinimal(t *testing.T) {
	stubWizardProviderReadiness(t, "claude")
	stdin := strings.NewReader("\n")
	var stdout bytes.Buffer
	wiz := runWizard(stdin, &stdout)

	if wiz.configName != "minimal" {
		t.Fatalf("runWizard(blank template).configName = %q, want minimal", wiz.configName)
	}
	if wiz.defaultProvider != "claude" {
		t.Fatalf("runWizard(blank template).defaultProvider = %q, want claude", wiz.defaultProvider)
	}
	out := stdout.String()
	if !strings.Contains(out, "minimal   — default coding agent (default)") {
		t.Fatalf("wizard output should advertise minimal as default:\n%s", out)
	}
	for _, removed := range []string{"gastown", "plasmacity"} {
		if strings.Contains(out, removed) {
			t.Fatalf("wizard output still offers the removed %s template:\n%s", removed, out)
		}
	}
}

// TestDoInitDefaultTemplateImportsOnlyBundledPacks pins that the default
// template no longer pulls the upstream gascity-packs planning pack: a fresh
// city imports only the packs bundled with pc.
func TestDoInitDefaultTemplateImportsOnlyBundledPacks(t *testing.T) {
	f := fsys.NewFake()

	var stdout, stderr bytes.Buffer
	code := doInit(f, "/bright-lights", defaultWizardConfig(), "", &stdout, &stderr, false)
	if code != 0 {
		t.Fatalf("doInit = %d, want 0; stderr: %s", code, stderr.String())
	}

	packData := f.Files[filepath.Join("/bright-lights", "pack.toml")]
	packCfg, err := config.Parse(packData)
	if err != nil {
		t.Fatalf("parsing pack.toml: %v", err)
	}
	if _, ok := packCfg.Imports["pc"]; ok {
		t.Fatalf("default pack.toml imports the removed gascity planning pack:\n%s", packData)
	}
	if _, ok := packCfg.Imports["core"]; !ok {
		t.Fatalf("default pack.toml imports = %v, want the bundled core pack:\n%s", packCfg.Imports, packData)
	}
	for name, imp := range packCfg.Imports {
		if strings.Contains(imp.Source, "gascity-packs") {
			t.Fatalf("default pack.toml import %q points at upstream gascity-packs: %s", name, imp.Source)
		}
	}
}

func TestDoInitExplicitMinimalTemplateDoesNotImportGascityPack(t *testing.T) {
	f := fsys.NewFake()

	var stdout, stderr bytes.Buffer
	code := doInit(f, "/bright-lights", wizardConfig{configName: "minimal"}, "", &stdout, &stderr, false)
	if code != 0 {
		t.Fatalf("doInit = %d, want 0; stderr: %s", code, stderr.String())
	}

	packData := f.Files[filepath.Join("/bright-lights", "pack.toml")]
	packCfg, err := config.Parse(packData)
	if err != nil {
		t.Fatalf("parsing pack.toml: %v", err)
	}
	if _, ok := packCfg.Imports["pc"]; ok {
		t.Fatalf("explicit minimal pack.toml imports pc unexpectedly:\n%s", packData)
	}
}

// TestInitTemplateHelpAndErrorAdvertiseAcceptedTemplates keeps the public
// --template flag help and the unknown-template error synchronized with the
// set normalizeInitTemplate accepts. plasmacity regressed here once: the parser
// accepted it but both strings omitted it, making it undiscoverable from the
// command contract.
func TestInitTemplateHelpAndErrorAdvertiseAcceptedTemplates(t *testing.T) {
	accepted := []string{"minimal", "custom", "empty"}

	// The upstream-pack templates are gone and must be refused.
	for _, removed := range []string{"gastown", "plasmacity"} {
		if _, err := normalizeInitTemplate(removed, true); err == nil {
			t.Errorf("normalizeInitTemplate(%q, true) = nil error, want unknown-template error", removed)
		}
	}

	// Every advertised template round-trips through the normalizer.
	for _, tmpl := range accepted {
		got, err := normalizeInitTemplate(tmpl, true)
		if err != nil {
			t.Errorf("normalizeInitTemplate(%q, true) error = %v, want nil", tmpl, err)
		}
		if got != tmpl {
			t.Errorf("normalizeInitTemplate(%q, true) = %q, want %q", tmpl, got, tmpl)
		}
	}

	// The --template flag help advertises every accepted template.
	flag := newInitCmd(io.Discard, io.Discard).Flags().Lookup("template")
	if flag == nil {
		t.Fatal("init command has no --template flag")
	}
	for _, tmpl := range accepted {
		if !strings.Contains(flag.Usage, tmpl) {
			t.Errorf("--template flag help %q missing accepted template %q", flag.Usage, tmpl)
		}
	}

	// The unknown-template error advertises every accepted template.
	_, err := normalizeInitTemplate("definitely-not-a-template", true)
	if err == nil {
		t.Fatal("normalizeInitTemplate(unknown, true) = nil error, want unknown-template error")
	}
	for _, tmpl := range accepted {
		if !strings.Contains(err.Error(), tmpl) {
			t.Errorf("unknown-template error %q missing accepted template %q", err.Error(), tmpl)
		}
	}
}
