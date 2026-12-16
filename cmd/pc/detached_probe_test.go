package main

import (
	"context"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestParseDetachedProbeSpec(t *testing.T) {
	tests := []struct {
		name    string
		spec    string
		want    detachedProbeSpec
		wantErr bool
	}{
		{
			name: "tmux spec",
			spec: "tmux:plasmacity:soak-loop",
			want: detachedProbeSpec{
				Kind:    "tmux",
				Socket:  "plasmacity",
				Session: "soak-loop",
			},
		},
		{
			name: "session keeps extra colons",
			spec: "tmux:plasmacity:scope:soak-loop",
			want: detachedProbeSpec{
				Kind:    "tmux",
				Socket:  "plasmacity",
				Session: "scope:soak-loop",
			},
		},
		{
			name:    "unsupported kind",
			spec:    "k8s:pod:agent",
			wantErr: true,
		},
		{
			name:    "missing session",
			spec:    "tmux:plasmacity",
			wantErr: true,
		},
		{
			name:    "empty socket",
			spec:    "tmux::soak-loop",
			wantErr: true,
		},
		{
			name:    "empty session",
			spec:    "tmux:plasmacity:",
			wantErr: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := parseDetachedProbeSpec(tt.spec)
			if tt.wantErr {
				if err == nil {
					t.Fatalf("parseDetachedProbeSpec(%q) error = nil, want error", tt.spec)
				}
				return
			}
			if err != nil {
				t.Fatalf("parseDetachedProbeSpec(%q) error = %v", tt.spec, err)
			}
			if !reflect.DeepEqual(got, tt.want) {
				t.Fatalf("parseDetachedProbeSpec(%q) = %+v, want %+v", tt.spec, got, tt.want)
			}
		})
	}
}

// TestProbeDetachedWork_LegacyTmuxSpecIsDeadWithoutRunningTmux pins the tmux
// removal: a legacy tmux:<socket>:<session> guard always probes dead (no tmux
// session can still be alive) and never execs a tmux binary.
func TestProbeDetachedWork_LegacyTmuxSpecIsDeadWithoutRunningTmux(t *testing.T) {
	marker := filepath.Join(t.TempDir(), "ran")
	installFakeTmux(t, `touch "$FAKE_TMUX_MARKER"; exit 0`)
	t.Setenv("FAKE_TMUX_MARKER", marker)

	got := probeDetachedWork(context.Background(), "tmux:plasmacity:soak-loop")
	if got.Status != detachedProbeDead {
		t.Fatalf("Status = %q, want %q (err=%v)", got.Status, detachedProbeDead, got.Err)
	}
	if _, err := os.Stat(marker); err == nil {
		t.Fatal("detached probe executed a tmux binary; tmux was removed")
	}
}

func TestProbeDetachedWork_MalformedSpecIsError(t *testing.T) {
	got := probeDetachedWorkWithTimeout(context.Background(), "tmux:plasmacity", time.Second)
	if got.Status != detachedProbeError {
		t.Fatalf("Status = %q, want %q", got.Status, detachedProbeError)
	}
	if got.Err == nil {
		t.Fatal("Err = nil, want parse error")
	}
}

func installFakeTmux(t *testing.T, body string) {
	t.Helper()
	dir := t.TempDir()
	path := filepath.Join(dir, "tmux")
	script := "#!/bin/sh\n" + body + "\n"
	if err := os.WriteFile(path, []byte(script), 0o755); err != nil {
		t.Fatalf("write fake tmux: %v", err)
	}
	pathEnv := dir
	if existing := os.Getenv("PATH"); strings.TrimSpace(existing) != "" {
		pathEnv += string(os.PathListSeparator) + existing
	}
	t.Setenv("PATH", pathEnv)
}
