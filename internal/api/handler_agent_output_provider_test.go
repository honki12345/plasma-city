package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/honki12345/plasma-city/internal/config"
	"github.com/honki12345/plasma-city/internal/session"
)

// agentTranscriptProvider picks the string transcript discovery and reads
// dispatch on for GET /agent/{name}/output and its stream. A custom provider's
// NAME carries no family signal ("flash-seat" is a gemini seat) or a misleading one
// ("kimi-k3-manifold" is a claude seat), so the session bead's family metadata
// must win, then the config chain's builtin ancestor, and only a name with no
// resolvable family falls through unchanged. PR #6144 (ga-0a1n5) gave the
// worker boundary's historyProvider a provider_kind rung for the same reason,
// but the ladders are deliberately not identical: historyProvider leads with
// the session Profile and falls back to the bead's recorded provider, while
// this helper takes no Profile rung and falls back to the config chain.
func TestAgentTranscriptProviderPrefersFamilyOverName(t *testing.T) {
	geminiBase := "builtin:gemini"
	claudeBase := "builtin:claude"
	cfg := &config.City{Providers: map[string]config.ProviderSpec{
		"flash-seat":       {Base: &geminiBase},
		"kimi-k3-manifold": {Base: &claudeBase},
		"claude-cmd-alias": {Command: "claude"},
		"test-agent":       {DisplayName: "Test Agent"},
	}}
	cases := []struct {
		name         string
		info         *session.Info
		providerName string
		want         string
	}{
		{
			name:         "bead builtin_ancestor wins over a config family and the name",
			info:         &session.Info{Provider: "flash-seat", ProviderKind: "gemini", BuiltinAncestor: "gemini"},
			providerName: "flash-seat",
			want:         "gemini",
		},
		{
			name:         "bead provider_kind wins when builtin_ancestor is absent",
			info:         &session.Info{Provider: "kimi-k3-manifold", ProviderKind: "claude"},
			providerName: "kimi-k3-manifold",
			want:         "claude",
		},
		{
			name:         "bead family beats a contradicting config chain",
			info:         &session.Info{Provider: "kimi-k3-manifold", ProviderKind: "gemini"},
			providerName: "kimi-k3-manifold",
			want:         "gemini",
		},
		{
			name:         "no bead: config base chain resolves the gemini family",
			providerName: "flash-seat",
			want:         "gemini",
		},
		{
			name:         "no bead: kimi-named claude descendant resolves to claude",
			providerName: "kimi-k3-manifold",
			want:         "claude",
		},
		{
			name:         "no bead: legacy command-matched alias inherits the builtin",
			providerName: "claude-cmd-alias",
			want:         "claude",
		},
		{
			name:         "bead without family metadata falls through to the config chain",
			info:         &session.Info{Provider: "flash-seat"},
			providerName: "flash-seat",
			want:         "gemini",
		},
		{
			name:         "blank bead kind falls through to the config chain",
			info:         &session.Info{Provider: "flash-seat", ProviderKind: "  ", BuiltinAncestor: " "},
			providerName: "flash-seat",
			want:         "gemini",
		},
		{
			name:         "bare builtin name keeps resolving to itself",
			providerName: "claude",
			want:         "claude",
		},
		{
			name:         "bare builtin with a bead and no stamped family stays itself",
			info:         &session.Info{Provider: "codex"},
			providerName: "codex",
			want:         "codex",
		},
		{
			name:         "fully custom provider with no family keeps its name",
			providerName: "test-agent",
			want:         "test-agent",
		},
		{
			name:         "unknown provider keeps its name",
			providerName: "claude/tmux-cli",
			want:         "claude/tmux-cli",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := agentTranscriptProvider(tc.info, tc.providerName, cfg)
			if got != tc.want {
				ancestor, kind := "<nil>", "<nil>"
				if tc.info != nil {
					ancestor, kind = tc.info.BuiltinAncestor, tc.info.ProviderKind
				}
				t.Fatalf("agentTranscriptProvider(BuiltinAncestor=%q, ProviderKind=%q, name=%q) = %q, want %q", ancestor, kind, tc.providerName, got, tc.want)
			}
		})
	}
}

// agentTranscriptProvider must not dereference a nil config when the server
// has no city config loaded.
func TestAgentTranscriptProviderNilConfigFallsBackToName(t *testing.T) {
	if got := agentTranscriptProvider(nil, "flash-seat", nil); got != "flash-seat" {
		t.Fatalf("agentTranscriptProvider(nil, flash-seat, nil) = %q, want flash-seat", got)
	}
	info := &session.Info{ProviderKind: "gemini"}
	if got := agentTranscriptProvider(info, "flash-seat", nil); got != "gemini" {
		t.Fatalf("agentTranscriptProvider(kind=gemini, flash-seat, nil) = %q, want gemini", got)
	}
}

// The inverse name collision, resolved from config alone: a claude descendant
// NAMED "kimi-k3-manifold" with no session bead must discover and read its
// Claude JSONL through the Claude reader. Dispatching on the name routed it to
// the Kimi discovery, which found nothing.
func TestAgentOutputReadsClaudeFamilyTranscriptDespiteKimiName(t *testing.T) {
	state := newSessionFakeState(t)
	rigDir := t.TempDir()
	state.cfg.Rigs = []config.Rig{{Name: "myrig", Path: rigDir}}
	state.cfg.Agents[0].Provider = "kimi-k3-manifold"
	claudeBase := "builtin:claude"
	state.cfg.Providers = map[string]config.ProviderSpec{
		"kimi-k3-manifold": {Base: &claudeBase},
	}

	searchBase := t.TempDir()
	writeSessionJSONL(t, searchBase, rigDir,
		`{"uuid":"1","parentUuid":"","type":"user","message":"{\"role\":\"user\",\"content\":\"hello claude\"}","timestamp":"2025-01-01T00:00:00Z"}`,
		`{"uuid":"2","parentUuid":"1","type":"assistant","message":"{\"role\":\"assistant\",\"content\":\"hello from a kimi-named claude seat\"}","timestamp":"2025-01-01T00:00:01Z"}`,
	)

	srv := newServerWithSearchPaths(state, searchBase)
	h := newTestCityHandlerWith(t, state, srv)
	req := httptest.NewRequest("GET", cityURL(state, "/agent/myrig/worker/output?tail=0"), nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d; body: %s", rec.Code, http.StatusOK, rec.Body.String())
	}
	var resp agentOutputResponse
	if err := json.NewDecoder(rec.Body).Decode(&resp); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if resp.Format != "conversation" {
		t.Fatalf("Format = %q, want conversation", resp.Format)
	}
	if len(resp.Turns) != 2 || resp.Turns[1].Text != "hello from a kimi-named claude seat" {
		t.Fatalf("Turns = %+v, want the two Claude JSONL turns", resp.Turns)
	}
}

// A bare builtin provider name keeps working end to end: no bead family, no
// config chain, the name itself selects the reader.
func TestAgentOutputBareBuiltinProviderKeepsWorking(t *testing.T) {
	state := newFakeState(t)
	rigDir := t.TempDir()
	state.cfg.Rigs = []config.Rig{{Name: "myrig", Path: rigDir}}
	state.cfg.Agents[0].Provider = "claude"
	state.cfg.Providers = map[string]config.ProviderSpec{}

	searchBase := t.TempDir()
	writeSessionJSONL(t, searchBase, rigDir,
		`{"uuid":"1","parentUuid":"","type":"user","message":"{\"role\":\"user\",\"content\":\"bare\"}","timestamp":"2025-01-01T00:00:00Z"}`,
		`{"uuid":"2","parentUuid":"1","type":"assistant","message":"{\"role\":\"assistant\",\"content\":\"builtin\"}","timestamp":"2025-01-01T00:00:01Z"}`,
	)

	srv := newServerWithSearchPaths(state, searchBase)
	h := newTestCityHandlerWith(t, state, srv)
	req := httptest.NewRequest("GET", cityURL(state, "/agent/myrig/worker/output?tail=0"), nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d; body: %s", rec.Code, http.StatusOK, rec.Body.String())
	}
	var resp agentOutputResponse
	if err := json.NewDecoder(rec.Body).Decode(&resp); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if len(resp.Turns) != 2 || resp.Turns[1].Text != "builtin" {
		t.Fatalf("Turns = %+v, want the two Claude turns", resp.Turns)
	}
}
