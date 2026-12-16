package main

import (
	"strings"

	"github.com/honki12345/plasma-city/internal/doltauth"
)

func applyResolvedDoltAuthEnv(env map[string]string, authScopeRoot, fallbackUser string) {
	if env == nil {
		return
	}
	auth := doltauth.ResolveScopedFromEnv(authScopeRoot, fallbackUser, env)
	applyResolvedAuthValue(env, "PC_DOLT_USER", auth.User)
	applyResolvedAuthValue(env, "PC_DOLT_PASSWORD", auth.Password)
	applyResolvedAuthValue(env, "BEADS_CREDENTIALS_FILE", auth.CredentialsFileOverride)
}

func applyResolvedAuthValue(env map[string]string, key, value string) {
	if env == nil {
		return
	}
	if trimmed := strings.TrimSpace(value); trimmed != "" {
		env[key] = trimmed
		return
	}
	delete(env, key)
}
