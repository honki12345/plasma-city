package main

import (
	"encoding/json"
	"testing"
)

func TestBuildT3BridgeStartupEnvelope_UsesTemplateForGroupingAgent(t *testing.T) {
	tp := TemplateParams{
		TemplateName:             "t3code/polecat",
		InstanceName:             "t3code/polecat-1",
		SessionName:              "t3code--polecat-1",
		EffectiveSessionProvider: "t3bridge",
		WorkDir:                  "/data/projects/pc/.pc/worktrees/t3code/polecat/furiosa",
		Command:                  "codex",
		Env: map[string]string{
			"PC_CITY_PATH":    "/data/projects/pc",
			"PC_PROVIDER":     "codex",
			"PC_AGENT":        "t3code/polecat-1",
			"PC_TEMPLATE":     "t3code/polecat",
			"PC_SESSION_NAME": "t3code--polecat-1",
		},
	}

	raw := buildT3BridgeStartupEnvelope(tp, "prime")
	var envelope map[string]any
	if err := json.Unmarshal(raw, &envelope); err != nil {
		t.Fatalf("unmarshal envelope: %v", err)
	}

	gc, ok := envelope["pc"].(map[string]any)
	if !ok {
		t.Fatalf("pc section missing: %#v", envelope["pc"])
	}
	if got := gc["agent"]; got != "t3code/polecat" {
		t.Fatalf("pc.agent = %#v, want t3code/polecat", got)
	}
	if got := gc["template"]; got != "t3code/polecat" {
		t.Fatalf("pc.template = %#v, want t3code/polecat", got)
	}
	if got := gc["sessionName"]; got != "t3code--polecat-1" {
		t.Fatalf("pc.sessionName = %#v, want t3code--polecat-1", got)
	}
}

func TestBuildT3BridgeStartupEnvelope_NamedSessionPublishesTemplatePatchIdentity(t *testing.T) {
	tp := TemplateParams{
		TemplateName:             "crew",
		InstanceName:             "t3code/gastown.crew",
		Alias:                    "t3code/gastown.crew",
		SessionName:              "t3code--gastown__crew",
		EffectiveSessionProvider: "t3bridge",
		WorkDir:                  "/data/projects/pc/.pc/worktrees/t3code/crew/gastown.crew",
		Command:                  "codex",
		Env: map[string]string{
			"PC_CITY_PATH":    "/data/projects/pc",
			"PC_PROVIDER":     "codex",
			"PC_AGENT":        "t3code/gastown.crew",
			"PC_TEMPLATE":     "crew",
			"PC_SESSION_NAME": "t3code--gastown__crew",
		},
	}

	raw := buildT3BridgeStartupEnvelope(tp, "prime")
	var envelope map[string]any
	if err := json.Unmarshal(raw, &envelope); err != nil {
		t.Fatalf("unmarshal envelope: %v", err)
	}

	gc, ok := envelope["pc"].(map[string]any)
	if !ok {
		t.Fatalf("pc section missing: %#v", envelope["pc"])
	}
	if got := gc["template"]; got != "crew" {
		t.Fatalf("pc.template = %#v, want crew", got)
	}
}
