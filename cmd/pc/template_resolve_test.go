package main

import "testing"

func TestIsOperationalScript(t *testing.T) {
	cases := []struct {
		rel  string
		want bool
	}{
		{"city-start.sh", true},
		{"city-stop.sh", true},
		{"update-plasmacity.sh", true},
		{"update-external-tools.sh", true},
		// Non-operational / agent-relevant scripts stay content-hashed.
		{"pc-human-notify.sh", false},
		{"hq-noms-recovery.sh", false},
		{"embedder-eval.py", false},
		{"pc-beads-bd.sh", false},
		// Prefix must be followed by a hyphen + a name + .sh; bare stems and
		// non-.sh extensions are not operational.
		{"city.sh", false},
		{"update.sh", false},
		{"city-start.py", false},
		{"update-plasmacity.txt", false},
		{"a.sh", false},
		// Match is on the basename, not a substring of the path.
		{"sub/update-plasmacity.sh", true},
		{"my-update-tool.sh", false},
	}
	for _, c := range cases {
		if got := isOperationalScript(c.rel); got != c.want {
			t.Errorf("isOperationalScript(%q) = %v, want %v", c.rel, got, c.want)
		}
	}
}

func TestT3BridgeStartupEnvelopeModel_PrefersResolvedEnvModel(t *testing.T) {
	tp := TemplateParams{
		Env: map[string]string{
			"PC_PROVIDER": "codex",
			"PC_MODEL":    "gpt-5.4-mini",
		},
	}

	if got := t3BridgeStartupEnvelopeModel(tp.Env["PC_PROVIDER"], tp); got != "gpt-5.4-mini" {
		t.Fatalf("startupEnvelopeModel() = %q, want gpt-5.4-mini", got)
	}
}

func TestT3BridgeStartupEnvelopeModel_UsesCurrentProviderDefaults(t *testing.T) {
	tests := []struct {
		name string
		tp   TemplateParams
		want string
	}{
		{
			name: "codex",
			tp:   TemplateParams{Env: map[string]string{"PC_PROVIDER": "codex"}},
			want: "gpt-5-codex",
		},
		{
			name: "codex-mini",
			tp:   TemplateParams{Env: map[string]string{"PC_PROVIDER": "codex-mini"}},
			want: "claude-opus-4-6",
		},
		{
			name: "claude",
			tp:   TemplateParams{Env: map[string]string{"PC_PROVIDER": "claude"}},
			want: "claude-opus-4-6",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := t3BridgeStartupEnvelopeModel(tt.tp.Env["PC_PROVIDER"], tt.tp); got != tt.want {
				t.Fatalf("startupEnvelopeModel() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestTemplateParamsToConfigInjectsGCAliasFromAlias(t *testing.T) {
	tp := TemplateParams{
		Command:                  "codex",
		TemplateName:             "t3code/witness",
		InstanceName:             "t3code/witness",
		Alias:                    "t3code/witness",
		EffectiveSessionProvider: "t3bridge",
		Env: map[string]string{
			"PC_AGENT":        "t3code/witness",
			"PC_SESSION_NAME": "t3code--witness",
		},
	}

	cfg := templateParamsToConfig(tp)
	if got := cfg.Env["PC_ALIAS"]; got != "t3code/witness" {
		t.Fatalf("PC_ALIAS = %q, want %q", got, "t3code/witness")
	}
}

func TestTemplateParamsToConfigPreservesExistingGCAlias(t *testing.T) {
	tp := TemplateParams{
		Command:                  "codex",
		TemplateName:             "deacon",
		InstanceName:             "deacon",
		Alias:                    "deacon",
		EffectiveSessionProvider: "t3bridge",
		Env: map[string]string{
			"PC_AGENT":        "deacon",
			"PC_SESSION_NAME": "deacon",
			"PC_ALIAS":        "custom-alias",
		},
	}

	cfg := templateParamsToConfig(tp)
	if got := cfg.Env["PC_ALIAS"]; got != "custom-alias" {
		t.Fatalf("PC_ALIAS = %q, want %q", got, "custom-alias")
	}
	if got := tp.Env["PC_ALIAS"]; got != "custom-alias" {
		t.Fatalf("tp.Env[PC_ALIAS] mutated to %q", got)
	}
}

func TestTemplateParamsToConfigDoesNotInjectGCAliasForNonT3Provider(t *testing.T) {
	tp := TemplateParams{
		Command:                  "codex",
		TemplateName:             "deacon",
		InstanceName:             "deacon",
		Alias:                    "deacon",
		EffectiveSessionProvider: "",
		Env: map[string]string{
			"PC_AGENT":        "deacon",
			"PC_SESSION_NAME": "deacon",
		},
	}

	cfg := templateParamsToConfig(tp)
	if got := cfg.Env["PC_ALIAS"]; got != "" {
		t.Fatalf("PC_ALIAS = %q, want empty for non-t3 provider", got)
	}
}

func TestBuildT3BridgeStartupEnvelopeOnlyForT3Provider(t *testing.T) {
	nonT3 := TemplateParams{
		Command:                  "codex",
		TemplateName:             "deacon",
		InstanceName:             "deacon",
		EffectiveSessionProvider: "",
		Env: map[string]string{
			"PC_CITY_PATH": "/data/projects/pc",
			"PC_PROVIDER":  "codex",
		},
	}
	if got := buildT3BridgeStartupEnvelope(nonT3, "prompt"); got != nil {
		t.Fatalf("buildT3BridgeStartupEnvelope(nonT3) = %q, want nil", string(got))
	}

	t3 := nonT3
	t3.EffectiveSessionProvider = "t3bridge"
	if got := buildT3BridgeStartupEnvelope(t3, "prompt"); len(got) == 0 {
		t.Fatal("buildT3BridgeStartupEnvelope(t3) = empty, want envelope")
	}
}
