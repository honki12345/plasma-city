package rex

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/honki12345/plasma-city/internal/runtime"
)

// LivePiEnvVar opts into the live Pi journeys: the real pi CLI started in a
// Rex tab by this provider. They send no model request (pi runs --offline and
// nothing is submitted), but they read the host's pi setup, so they are off
// by default and separate from PC_REX_LIVE_TESTS.
const LivePiEnvVar = "PC_LIVE_PI"

// startLivePi starts pi in a Rex tab of a "PC test …" session (closed on
// cleanup) in a fresh temp folder that holds a .pi directory, so pi asks
// whether to trust it unless approve is set. It waits until pi either reports
// itself blocked or shows its editor.
func startLivePi(t *testing.T, name string, approve bool) *Provider {
	t.Helper()
	if testing.Short() || strings.TrimSpace(os.Getenv(LivePiEnvVar)) != "1" {
		t.Skip("skipping live Pi journey; set " + LivePiEnvVar + "=1 to run it against the local Rex server and the pi CLI")
	}
	piPath, err := exec.LookPath("pi")
	if err != nil {
		t.Skip("pi CLI not found: " + err.Error())
	}
	p := newLiveProviderGated(t)
	work, err := os.MkdirTemp("/tmp", "pc-test-pi-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(work) })
	if err := os.MkdirAll(filepath.Join(work, ".pi"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(work, ".pi", "settings.json"), []byte("{}\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	cmd := fmt.Sprintf("%q --offline --no-session", piPath)
	if approve {
		cmd += " --approve"
	}
	if err := p.Start(context.Background(), name, runtime.Config{
		WorkDir:      work,
		Command:      cmd,
		ProcessNames: []string{"pi", "node"},
		// Plasma City's own startup-dialog helper must not answer pi's
		// trust prompt here: the journey answers it through Respond.
		AcceptStartupDialogs: boolPtr(false),
		Env:                  map[string]string{"PC_PROVIDER": "pi"},
	}); err != nil {
		t.Fatalf("Start pi: %v", err)
	}
	return p
}

func boolPtr(b bool) *bool { return &b }

// TestLivePiTrustPromptRespond starts pi in an untrusted folder (no
// --approve). Pi opens its "Trust project folder?" selector and reports OSC
// 7501 blocked/permission. The provider must report it as a pending approval
// with pi's options, refuse a nudge into it, and answer "approve" through
// Respond — which picks "Trust (this session only)", so pi's trust.json is not
// changed — after which pi reaches its editor.
func TestLivePiTrustPromptRespond(t *testing.T) {
	const name = "pi_trust"
	p := startLivePi(t, name, false)
	trustBefore, _ := os.ReadFile(filepath.Join(os.Getenv("HOME"), ".pi", "agent", "trust.json"))

	var pending *runtime.PendingInteraction
	livePoll(t, "pi's trust prompt reported as pending", 30*time.Second, func() (bool, string) {
		var err error
		pending, err = p.Pending(name)
		return err == nil && pending != nil && len(pending.Options) >= 2, fmt.Sprintf("%+v %v", pending, err)
	})
	screen, _ := p.Peek(name, 16)
	t.Logf("pending: kind=%s prompt=%q source=%s options=%q id=%s\nscreen:\n%s",
		pending.Kind, pending.Prompt, pending.Metadata["source"], pending.Options, pending.RequestID, screen)
	if pending.Kind != "approval" || pending.Prompt != "Trust project folder?" || pending.Metadata["source"] != "program_status" {
		t.Fatalf("pending = %+v", pending)
	}
	if err := p.Nudge(name, runtime.TextContent("hello")); !errors.Is(err, runtime.ErrPendingInteraction) {
		t.Fatalf("Nudge into the trust prompt = %v, want ErrPendingInteraction", err)
	}
	if err := p.Respond(name, runtime.InteractionResponse{Action: "approve", RequestID: pending.RequestID}); err != nil {
		screen, _ := p.Peek(name, 20)
		t.Fatalf("Respond(approve): %v\nscreen:\n%s", err, screen)
	}
	livePoll(t, "pi past the trust prompt", 30*time.Second, func() (bool, string) {
		got, err := p.Pending(name)
		ps := ""
		if b, ok, _ := p.loadBinding(name); ok {
			if r, err := p.api.programStatus(context.Background(), b.SessionID, b.BlockID); err == nil {
				if root, ok := rootRecord(r); ok {
					ps = root.State
				}
			}
		}
		return err == nil && got == nil && ps == "idle", fmt.Sprintf("pending=%+v err=%v status=%s", got, err, ps)
	})
	if !p.IsRunning(name) {
		t.Fatal("pi exited after the trust answer")
	}
	after, _ := p.Peek(name, 40)
	t.Logf("screen after Respond(approve) (pi running, status idle):\n%s", tailLines(strings.TrimRight(after, " \n"), 4))
	trustAfter, _ := os.ReadFile(filepath.Join(os.Getenv("HOME"), ".pi", "agent", "trust.json"))
	if string(trustBefore) != string(trustAfter) {
		t.Fatal("pi's trust.json changed: approve must trust this run only")
	}
}

// TestLivePiApproveHasNoPrompt starts pi the way Plasma City's Pi agents run
// (--approve): it must come up with nothing pending.
func TestLivePiApproveHasNoPrompt(t *testing.T) {
	const name = "pi_approve"
	p := startLivePi(t, name, true)
	livePoll(t, "pi idle with --approve", 30*time.Second, func() (bool, string) {
		idle, err := p.SnapshotIdle(name)
		return err == nil && idle, fmt.Sprintf("idle=%v err=%v", idle, err)
	})
	if got, err := p.Pending(name); err != nil || got != nil {
		t.Fatalf("Pending with --approve = %+v, %v; want nothing", got, err)
	}
	screen, _ := p.Peek(name, 4)
	t.Logf("pi with --approve, nothing pending:\n%s", screen)
}
