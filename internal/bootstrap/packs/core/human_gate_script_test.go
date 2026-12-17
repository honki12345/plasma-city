package core

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const renudgeScriptPath = "assets/scripts/renudge-stale-human-gates.sh"

// fakeGatePC writes a fake `pc` that serves one open human gate (ca-gate) whose
// only blocking dependency is ca-verify, with ca-verify's status read from
// verifyStatusFile so a test can flip it between runs. The gate belongs to the
// workflow root ca-root, whose input convoy tracks the request card ca-req.
// Every invocation is logged to pc.log.
func fakeGatePC(t *testing.T) (binDir, logPath, verifyStatusFile string) {
	t.Helper()
	binDir = t.TempDir()
	logPath = filepath.Join(binDir, "pc.log")
	verifyStatusFile = filepath.Join(binDir, "verify-status")
	if err := os.WriteFile(verifyStatusFile, []byte("open"), 0o644); err != nil {
		t.Fatal(err)
	}
	script := `#!/bin/sh
printf 'pc %s\n' "$*" >> ` + logPath + `
case "$*" in
  "rig list --json") echo '{"rigs":[]}' ;;
  "bd gate list --limit 0 --json")
    echo '[{"id":"ca-gate","await_type":"human","status":"open","created_at":"2026-01-01T00:00:00Z"}]' ;;
  "bd show ca-gate --json")
    echo '[{"id":"ca-gate","title":"핫픽스 병합 승인","await_type":"human","status":"open",
      "metadata":{"pc.root_bead_id":"ca-root"},
      "dependencies":[{"issue_id":"ca-gate","depends_on_id":"ca-verify","type":"blocks"},
                      {"issue_id":"ca-gate","depends_on_id":"ca-root","type":"parent-child"}]}]' ;;
  "bd show ca-verify --json") echo "[{\"id\":\"ca-verify\",\"status\":\"$(cat ` + verifyStatusFile + `)\"}]" ;;
  "bd show ca-root --json")
    echo '[{"id":"ca-root","status":"in_progress","metadata":{"pc.kind":"workflow","pc.input_convoy_id":"ca-convoy"}}]' ;;
  "bd show ca-convoy --json")
    echo '[{"id":"ca-convoy","dependencies":[{"issue_id":"ca-convoy","depends_on_id":"ca-req","type":"tracks"}]}]' ;;
  "bd show ca-req --json")
    echo '[{"id":"ca-req","title":"탭 줄 여백","external_ref":"https://github.com/acme/erp/pull/42"}]' ;;
  "dashboard serve") echo "The dashboard is served by the pc supervisor at http://127.0.0.1:1" ;;
  mail\ send*) echo "Sent message m1 to human" ;;
  *) ;;
esac
exit 0
`
	if err := os.WriteFile(filepath.Join(binDir, "pc"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	return binDir, logPath, verifyStatusFile
}

var renudgeEnvKeys = map[string]struct{}{
	"PC_SESSION_ID":                  {},
	"PC_ALIAS":                       {},
	"PC_AGENT":                       {},
	"PC_STALE_GATE_THRESHOLD":        {},
	"PC_STALE_GATE_RENUDGE_INTERVAL": {},
	"PC_PACK_STATE_DIR":              {},
	"PC_ESCALATION_RECIPIENT":        {},
}

// TestRenudgeSkipsGateStillWaitingOnAnEarlierStep pins the "not the human's
// turn yet" rule: a formula creates its approval gate up front, and while the
// step it waits on (here ca-verify) is open, no reminder goes out — then, the
// moment that step closes, one "승인할 차례" notice goes out in Korean, from
// the controller, with the request card, its PR and no CLI command for the
// human, after archiving the gate's earlier notices.
func TestRenudgeSkipsGateStillWaitingOnAnEarlierStep(t *testing.T) {
	binDir, logPath, verifyStatus := fakeGatePC(t)
	stateDir := t.TempDir()
	env := []string{"PC_PACK_STATE_DIR=" + stateDir, "PC_CITY=" + t.TempDir()}

	if out, err := runPackScript(t, renudgeScriptPath, binDir, renudgeEnvKeys, env); err != nil {
		t.Fatalf("renudge failed: %v\n%s", err, out)
	}
	logged, _ := os.ReadFile(logPath)
	if strings.Contains(string(logged), "mail send") {
		t.Fatalf("a gate still waiting on an open step must not be reminded, got:\n%s", logged)
	}

	if err := os.WriteFile(verifyStatus, []byte("closed"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Truncate(logPath, 0); err != nil {
		t.Fatal(err)
	}
	if out, err := runPackScript(t, renudgeScriptPath, binDir, renudgeEnvKeys, env); err != nil {
		t.Fatalf("renudge failed: %v\n%s", err, out)
	}
	logged, _ = os.ReadFile(logPath)
	log := string(logged)
	for _, want := range []string{
		"mail archive --to human --subject-contains ca-gate",
		"mail send human -s 승인할 차례: 핫픽스 병합 승인 (카드 ca-req · 탭 줄 여백 · 관문 ca-gate)",
		"요청 카드: ca-req 탭 줄 여백",
		"PR: https://github.com/acme/erp/pull/42",
		"승인하는 법:",
		"--from controller",
	} {
		if !strings.Contains(log, want) {
			t.Errorf("freed gate notice missing %q, got:\n%s", want, log)
		}
	}
	if strings.Contains(log, "gate resolve") {
		t.Errorf("a human recipient must not be handed the CLI command, got:\n%s", log)
	}
	archive := strings.Index(log, "mail archive")
	send := strings.Index(log, "mail send")
	if archive < 0 || send < 0 || archive > send {
		t.Errorf("earlier notices must be archived before the new one is sent, got:\n%s", log)
	}

	// Within the (3h default) interval the same gate is not mailed again.
	if err := os.Truncate(logPath, 0); err != nil {
		t.Fatal(err)
	}
	if out, err := runPackScript(t, renudgeScriptPath, binDir, renudgeEnvKeys, env); err != nil {
		t.Fatalf("renudge failed: %v\n%s", err, out)
	}
	logged, _ = os.ReadFile(logPath)
	if strings.Contains(string(logged), "mail send") {
		t.Fatalf("a gate reminded within the interval must not be mailed again, got:\n%s", logged)
	}
}

// TestRenudgeCountsFromTheHumansTurn pins the threshold clock: a gate that was
// never seen waiting starts its clock when first seen ready, so an old gate is
// not reminded on the first sweep that sees it ready.
func TestRenudgeCountsFromTheHumansTurn(t *testing.T) {
	binDir, logPath, verifyStatus := fakeGatePC(t)
	if err := os.WriteFile(verifyStatus, []byte("closed"), 0o644); err != nil {
		t.Fatal(err)
	}
	env := []string{"PC_PACK_STATE_DIR=" + t.TempDir(), "PC_CITY=" + t.TempDir()}
	if out, err := runPackScript(t, renudgeScriptPath, binDir, renudgeEnvKeys, env); err != nil {
		t.Fatalf("renudge failed: %v\n%s", err, out)
	}
	logged, _ := os.ReadFile(logPath)
	if strings.Contains(string(logged), "mail send") {
		t.Fatalf("the threshold must count from when the gate became the human's turn, got:\n%s", logged)
	}
}
