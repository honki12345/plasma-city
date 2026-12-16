package worker

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/honki12345/plasma-city/internal/beads"
	"github.com/honki12345/plasma-city/internal/runtime"
	sessionpkg "github.com/honki12345/plasma-city/internal/session"
	"github.com/honki12345/plasma-city/internal/sessionlog"
)

// historyProvider picks the string sessionlog dispatches transcript reads and
// tail-activity derivation on. A custom provider's NAME carries no family
// signal and may carry a misleading one ("kimi-k3-manifold" is a claude seat),
// so the raw provider_kind must win over the name. The worker_profile override
// stays on top, and a session without a kind keeps resolving by name.
func TestHistoryProviderPrefersProviderKindOverName(t *testing.T) {
	cases := []struct {
		name         string
		profile      Profile
		specProvider string
		info         sessionpkg.Info
		want         string
		wantFamily   string
	}{
		{
			name:         "custom gemini alias reads through the gemini family",
			specProvider: "flash-seat",
			info:         sessionpkg.Info{Provider: "flash-seat", ProviderKind: "gemini"},
			want:         "gemini",
			wantFamily:   "gemini",
		},
		{
			name:         "claude alias with kimi in its name reads through claude",
			specProvider: "kimi-k3-manifold",
			info:         sessionpkg.Info{Provider: "kimi-k3-manifold", ProviderKind: "claude"},
			want:         "claude",
			wantFamily:   "claude",
		},
		{
			name:         "bare provider without a kind keeps resolving by name",
			specProvider: "codex-mini",
			info:         sessionpkg.Info{Provider: "codex-mini"},
			want:         "codex-mini",
			wantFamily:   "codex",
		},
		{
			name:         "blank kind falls through to the name",
			specProvider: "codex-mini",
			info:         sessionpkg.Info{Provider: "codex-mini", ProviderKind: "  "},
			want:         "codex-mini",
			wantFamily:   "codex",
		},
		{
			name:         "empty info falls back to the spec provider",
			specProvider: "codex-mini",
			info:         sessionpkg.Info{},
			want:         "codex-mini",
			wantFamily:   "codex",
		},
		{
			name:         "worker profile still wins over the kind",
			profile:      ProfileClaudeTmuxCLI,
			specProvider: "claude",
			info:         sessionpkg.Info{Provider: "flash-seat", ProviderKind: "gemini"},
			want:         string(ProfileClaudeTmuxCLI),
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := &SessionHandle{session: SessionSpec{Profile: tc.profile, Provider: tc.specProvider}}
			got := h.historyProvider(tc.info)
			if got != tc.want {
				t.Fatalf("historyProvider(Provider=%q, ProviderKind=%q) = %q, want %q", tc.info.Provider, tc.info.ProviderKind, got, tc.want)
			}
			if tc.wantFamily != "" {
				if family := sessionlog.ProviderFamily(got); family != tc.wantFamily {
					t.Fatalf("ProviderFamily(%q) = %q, want %q", got, family, tc.wantFamily)
				}
			}
		})
	}
}

// The inverse name collision: a claude seat NAMED "kimi-k3-manifold" must not
// be routed to the Kimi reader because of the "kimi" substring in its name.
func TestSessionHandleReadsClaudeKindTranscriptDespiteKimiName(t *testing.T) {
	root := t.TempDir()
	workDir := t.TempDir()
	handle := newCustomKindHandle(t, root, workDir, "kimi-k3-manifold", "claude", sessionpkg.ProviderResume{
		SessionIDFlag: "--session-id",
		ResumeFlag:    "--resume",
	})
	if err := handle.Start(context.Background()); err != nil {
		t.Fatalf("Start: %v", err)
	}
	info, err := handle.manager.Get(handle.sessionID)
	if err != nil {
		t.Fatalf("Get(%q): %v", handle.sessionID, err)
	}
	if info.SessionKey == "" {
		t.Fatal("session key was not generated for the session-id provider")
	}
	if info.ProviderKind != "claude" {
		t.Fatalf("Info.ProviderKind = %q, want claude", info.ProviderKind)
	}

	slugDir := filepath.Join(root, sessionlog.ProjectSlug(workDir))
	if err := os.MkdirAll(slugDir, 0o755); err != nil {
		t.Fatalf("MkdirAll(%q): %v", slugDir, err)
	}
	writeWorkerTestJSONL(t, filepath.Join(slugDir, info.SessionKey+".jsonl"), []map[string]any{
		{"type": "user", "uuid": "u1", "message": map[string]any{"role": "user", "content": "hello claude"}},
		{"type": "assistant", "uuid": "a1", "parentUuid": "u1", "message": map[string]any{
			"role":        "assistant",
			"model":       "claude-opus-4-5-20251101",
			"stop_reason": "end_turn",
			"content":     "hello from a kimi-named claude seat",
		}},
	})

	history, err := handle.History(context.Background(), HistoryRequest{})
	if err != nil {
		t.Fatalf("History: %v", err)
	}
	if len(history.Entries) != 2 {
		t.Fatalf("History().Entries = %d, want 2 claude turns", len(history.Entries))
	}
	if history.Entries[1].Actor != ActorAssistant || history.Entries[1].Text != "hello from a kimi-named claude seat" {
		t.Fatalf("Entries[1] = %s %q, want the assistant reply", history.Entries[1].Actor, history.Entries[1].Text)
	}
	if got := history.Entries[0].Provenance.Provider; got != "claude" {
		t.Fatalf("Provenance.Provider = %q, want claude", got)
	}
}

// newCustomKindHandle builds a session-backed handle for a custom provider
// alias (no canonical worker profile) whose family is carried only by the
// provider_kind session metadata, mirroring how cmd/pc stamps resolved custom
// providers.
func newCustomKindHandle(t *testing.T, searchRoot, workDir, provider, kind string, resume sessionpkg.ProviderResume) *SessionHandle {
	t.Helper()
	store := beads.NewMemStore()
	sp := runtime.NewFake()
	// The stale-resume-key probe delay is production timing, not what these
	// tests own; skip it so a keyed (session-id) start does not sleep.
	manager := sessionpkg.NewManagerWithOptions(store, sp, sessionpkg.WithStaleKeyDetectionWaiter(
		func(context.Context, string) error { return nil },
	))
	handle, err := NewSessionHandle(SessionHandleConfig{
		Manager:     manager,
		SearchPaths: []string{searchRoot},
		Session: SessionSpec{
			Template: "probe",
			Title:    "Probe",
			Command:  provider,
			WorkDir:  workDir,
			Provider: provider,
			Resume:   resume,
			Metadata: map[string]string{"provider_kind": kind},
		},
	})
	if err != nil {
		t.Fatalf("NewSessionHandle: %v", err)
	}
	return handle
}
