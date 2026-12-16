package main

import (
	"encoding/json"
	"path/filepath"
	"strings"
)

func applyT3BridgeRuntimeConfig(tp TemplateParams, env map[string]string) {
	if !templateParamsUseT3Bridge(tp) {
		return
	}
	alias := strings.TrimSpace(tp.Alias)
	if alias == "" {
		alias = strings.TrimSpace(env["PC_AGENT"])
	}
	if alias == "" {
		alias = strings.TrimSpace(tp.InstanceName)
	}
	if alias == "" {
		alias = strings.TrimSpace(tp.TemplateName)
	}
	if alias != "" && strings.TrimSpace(env["PC_ALIAS"]) == "" {
		env["PC_ALIAS"] = alias
	}
	if strings.TrimSpace(env["PC_PROVIDER"]) == "" && tp.ResolvedProvider != nil {
		env["PC_PROVIDER"] = tp.ResolvedProvider.Name
	}
}

func buildT3BridgeStartupEnvelope(tp TemplateParams, startupPrompt string) json.RawMessage {
	if !templateParamsUseT3Bridge(tp) {
		return nil
	}
	provider := ""
	if tp.ResolvedProvider != nil {
		provider = tp.ResolvedProvider.Name
	}
	if provider == "" {
		provider = tp.Env["PC_PROVIDER"]
	}
	envelope := map[string]any{
		"version": 1,
		"pc": map[string]any{
			"cityPath":    tp.Env["PC_CITY_PATH"],
			"cityName":    filepath.Base(tp.Env["PC_CITY_PATH"]),
			"rigName":     tp.RigName,
			"rigPath":     tp.RigRoot,
			"agent":       tp.TemplateName,
			"template":    tp.TemplateName,
			"sessionName": tp.SessionName,
		},
		"runtime": map[string]any{
			"provider":         provider,
			"model":            t3BridgeStartupEnvelopeModel(provider, tp),
			"sessionTransport": tp.EffectiveSessionProvider,
			"runtimeMode":      "full-access",
			"interactionMode":  "default",
			"workDir":          tp.WorkDir,
			"command":          tp.Command,
		},
		"startup": map[string]any{
			"promptTemplate": tp.TemplateName,
			"startupPrompt":  startupPrompt,
			"initialNudge":   tp.Hints.Nudge,
		},
		"context": map[string]any{
			"gcEnv": map[string]any{
				"PC_AGENT":        tp.Env["PC_AGENT"],
				"PC_PROVIDER":     provider,
				"PC_TEMPLATE":     tp.Env["PC_TEMPLATE"],
				"PC_CITY_PATH":    tp.Env["PC_CITY_PATH"],
				"PC_RIG":          tp.Env["PC_RIG"],
				"PC_SESSION_NAME": tp.Env["PC_SESSION_NAME"],
			},
		},
		"resume": map[string]any{
			"policy":                 "match-or-recreate",
			"allowThreadReuse":       true,
			"requiredThreadProvider": provider,
			"requiredThreadModel":    t3BridgeStartupEnvelopeModel(provider, tp),
		},
	}
	data, err := json.Marshal(envelope)
	if err != nil {
		return nil
	}
	return json.RawMessage(data)
}

func templateParamsUseT3Bridge(tp TemplateParams) bool {
	sessionProvider := strings.TrimSpace(tp.EffectiveSessionProvider)
	if sessionProvider == "" {
		sessionProvider = strings.TrimSpace(tp.SessionOverride)
	}
	if sessionProvider == "t3bridge" {
		return true
	}
	if strings.HasPrefix(sessionProvider, "exec:") {
		return isLegacyT3BridgeExecScript(strings.TrimPrefix(sessionProvider, "exec:"))
	}
	return false
}

func effectiveSessionProvider(sessionOverride, citySessionProvider string) string {
	if strings.TrimSpace(sessionOverride) != "" {
		return strings.TrimSpace(sessionOverride)
	}
	return strings.TrimSpace(citySessionProvider)
}

func t3BridgeStartupEnvelopeModel(provider string, tp TemplateParams) string {
	if strings.Contains(tp.Command, "--model ") {
		parts := strings.Fields(tp.Command)
		for i := 0; i < len(parts)-1; i++ {
			if parts[i] == "--model" {
				return parts[i+1]
			}
		}
	}
	if v := tp.Env["PC_MODEL"]; v != "" {
		return v
	}
	if provider == "codex" {
		return "gpt-5-codex"
	}
	return "claude-opus-4-6"
}
