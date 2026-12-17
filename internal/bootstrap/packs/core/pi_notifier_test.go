package core

import (
	"encoding/json"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

const piHookPackPath = "overlay/per-provider/pi/.pi/extensions/pc-hooks.js"

// piNotifierDriver loads the embedded Pi extension under node with a fake
// ExtensionAPI, starts a session, then plays the scenario steps written by the
// Go test: each step appends city files, flips the idle flag, and waits. Every
// pi.sendMessage call is printed as one JSON line for the test to inspect.
const piNotifierDriver = `
const fs = require("node:fs");
const [pluginPath, cityPath, stepsPath, twinPath] = process.argv.slice(2);
let idle = true;
function fakePi(handlers) {
  return {
    on(name, fn) { handlers[name] = fn; },
    sendMessage(message, options) {
      process.stdout.write(JSON.stringify({ message, options: options || {}, idle }) + "\n");
    },
  };
}
const handlers = {};
const twinHandlers = {};
const ctx = {
  cwd: cityPath,
  hasUI: true,
  isIdle: () => idle,
  sessionManager: { getSessionId: () => "pi-session-1" },
};
require(pluginPath)(fakePi(handlers));
handlers.session_start({ reason: "startup" }, ctx);
if (twinPath) {
  // A second copy of the same extension in the same process, as when Pi
  // loads it from provider args and from project auto-discovery.
  require(twinPath)(fakePi(twinHandlers));
  twinHandlers.session_start({ reason: "startup" }, ctx);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  for (const step of JSON.parse(fs.readFileSync(stepsPath, "utf8"))) {
    if (typeof step.idle === "boolean") idle = step.idle;
    if (step.append) fs.appendFileSync(step.append.file, step.append.text);
    if (step.write) fs.writeFileSync(step.write.file, step.write.text);
    await sleep(step.wait || 0);
  }
  handlers.session_shutdown({ reason: "quit" }, ctx);
  if (twinPath) twinHandlers.session_shutdown({ reason: "quit" }, ctx);
  process.stdout.write(JSON.stringify({ done: true }) + "\n");
})();
`

// fakePC answers the pc calls the extension makes: prime/hook --inject print
// nothing, nudge drain and mail check print canned reminders, and the plain
// work query prints the JSON in $FAKE_PC_HOOK_JSON. Every call is logged.
const fakePC = `#!/bin/sh
echo "$*" >> "$FAKE_PC_LOG"
case "$1 $2" in
  "nudge drain") echo "<system-reminder>queued nudge: check for assigned work</system-reminder>" ;;
  "mail check") echo "<system-reminder>You have 1 unread message from human</system-reminder>" ;;
  "hook ") cat "$FAKE_PC_HOOK_JSON" 2>/dev/null; exit 0 ;;
  *) : ;;
esac
exit 0
`

type piNotifierStep struct {
	Idle   *bool            `json:"idle,omitempty"`
	Append *piNotifierWrite `json:"append,omitempty"`
	Write  *piNotifierWrite `json:"write,omitempty"`
	Wait   int              `json:"wait,omitempty"`
}

type piNotifierWrite struct {
	File string `json:"file"`
	Text string `json:"text"`
}

type piNotifierSend struct {
	Message struct {
		CustomType string `json:"customType"`
		Content    string `json:"content"`
	} `json:"message"`
	Options struct {
		TriggerTurn bool   `json:"triggerTurn"`
		DeliverAs   string `json:"deliverAs"`
	} `json:"options"`
	Done bool `json:"done"`
}

func boolp(b bool) *bool { return &b }

// piNotifierRun is one staged node run of the extension: the driver argv,
// a hermetic environment, and the fake pc call log.
type piNotifierRun struct {
	args    []string
	env     []string
	logPath string
}

// stagePiNotifier stages the extension, a fake pc and a city for one scenario.
// It starts no process: TestPiNotifierUnderNode, the one Medium subprocess
// owner in this file, runs node on the result.
func stagePiNotifier(t *testing.T, hookJSON string, twin bool, steps func(city string) []piNotifierStep) piNotifierRun {
	t.Helper()
	plugin, err := fs.ReadFile(PackFS, piHookPackPath)
	if err != nil {
		t.Fatalf("read embedded Pi hook: %v", err)
	}
	home := t.TempDir()
	// The extension prepends /opt/homebrew/bin, /usr/local/bin, $HOME/go/bin
	// and $HOME/.local/bin to PATH; the fake pc lives in $HOME/go/bin.
	for _, dir := range []string{"/opt/homebrew/bin", "/usr/local/bin"} {
		if _, err := os.Stat(filepath.Join(dir, "pc")); err == nil {
			t.Skipf("%s/pc would shadow the fake pc", dir)
		}
	}
	binDir := filepath.Join(home, "go", "bin")
	if err := os.MkdirAll(binDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(binDir, "pc"), []byte(fakePC), 0o755); err != nil {
		t.Fatal(err)
	}
	city := filepath.Join(home, "city")
	if err := os.MkdirAll(filepath.Join(city, ".pc", "nudges"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(city, ".pc", "events.jsonl"), []byte(`{"seq":1,"type":"mail.sent","payload":{"message":{"to":"inbox.mayor"}}}`+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	stage := t.TempDir()
	pluginPath := filepath.Join(stage, "pc-hooks.js")
	if err := os.WriteFile(pluginPath, plugin, 0o644); err != nil {
		t.Fatal(err)
	}
	driverPath := filepath.Join(stage, "driver.js")
	if err := os.WriteFile(driverPath, []byte(piNotifierDriver), 0o644); err != nil {
		t.Fatal(err)
	}
	hookPath := filepath.Join(stage, "hook.json")
	if err := os.WriteFile(hookPath, []byte(hookJSON), 0o644); err != nil {
		t.Fatal(err)
	}
	stepsData, err := json.Marshal(steps(city))
	if err != nil {
		t.Fatal(err)
	}
	stepsPath := filepath.Join(stage, "steps.json")
	if err := os.WriteFile(stepsPath, stepsData, 0o644); err != nil {
		t.Fatal(err)
	}
	logPath := filepath.Join(stage, "pc.log")
	args := []string{driverPath, pluginPath, city, stepsPath}
	if twin {
		twinPath := filepath.Join(stage, "pc-hooks-twin.js")
		if err := os.WriteFile(twinPath, plugin, 0o644); err != nil {
			t.Fatal(err)
		}
		args = append(args, twinPath)
	}
	return piNotifierRun{
		args: args,
		env: []string{
			"HOME=" + home,
			"PATH=" + os.Getenv("PATH"),
			"PC_ALIAS=inbox.mayor",
			"PC_AGENT=inbox.mayor",
			"PC_SESSION_ID=ca-wisp-1",
			"PC_SESSION_NAME=inbox__mayor",
			"PC_CITY_PATH=" + city,
			"PC_PI_NOTIFY_INTERVAL_MS=40",
			"PC_PI_NOTIFY_WORK_DEBOUNCE_MS=120",
			"FAKE_PC_LOG=" + logPath,
			"FAKE_PC_HOOK_JSON=" + hookPath,
		},
		logPath: logPath,
	}
}

// parsePiNotifier decodes the driver's sendMessage lines and reads the pc log.
func parsePiNotifier(t *testing.T, run piNotifierRun, out []byte) ([]piNotifierSend, string) {
	t.Helper()
	var sends []piNotifierSend
	done := false
	for _, line := range strings.Split(strings.TrimSpace(string(out)), "\n") {
		var s piNotifierSend
		if err := json.Unmarshal([]byte(line), &s); err != nil {
			t.Fatalf("driver output line %q: %v", line, err)
		}
		if s.Done {
			done = true
			continue
		}
		sends = append(sends, s)
	}
	if !done {
		t.Fatalf("driver did not finish:\n%s", out)
	}
	pcLog, _ := os.ReadFile(run.logPath)
	return sends, string(pcLog)
}

// TestPiNotifierUnderNode executes the embedded Pi extension under node with
// a fake ExtensionAPI and a fake pc. It is the one subprocess owner in this
// file: the notifier is JavaScript that only node can run, so each scenario
// below stages files and this function starts the node process.
func TestPiNotifierUnderNode(t *testing.T) {
	nodeBin, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node not installed; cannot execute the Pi extension")
	}
	runNode := func(t *testing.T, run piNotifierRun) ([]piNotifierSend, string) {
		t.Helper()
		cmd := exec.Command(nodeBin, run.args...)
		cmd.Env = run.env
		out, err := cmd.Output()
		if err != nil {
			t.Fatalf("node driver: %v\n%s", err, out)
		}
		return parsePiNotifier(t, run, out)
	}
	t.Run("QueuedNudgeAndMail", func(t *testing.T) {
		piNotifierQueuedNudgeAndMail(t, runNode)
	})
	t.Run("RoutedWorkOnce", func(t *testing.T) {
		piNotifierRoutedWorkOnce(t, runNode)
	})
	t.Run("SingleInstancePerProcess", func(t *testing.T) {
		piNotifierSingleInstance(t, runNode)
	})
}

type piNotifierRunner func(t *testing.T, run piNotifierRun) ([]piNotifierSend, string)

// An idle session gets a queued nudge as a new turn within a tick, and a mail
// event that arrives while it works is drained and queued as a follow-up.
// Mail that predates the session (the first events.jsonl line) is not replayed.
func piNotifierQueuedNudgeAndMail(t *testing.T, runNode piNotifierRunner) {
	sends, pcLog := runNode(t, stagePiNotifier(t, "[]", false, func(city string) []piNotifierStep {
		queue := filepath.Join(city, ".pc", "nudges", "state.json")
		events := filepath.Join(city, ".pc", "events.jsonl")
		return []piNotifierStep{
			{Wait: 150},
			{Idle: boolp(true), Write: &piNotifierWrite{File: queue, Text: `{"pending":[{"id":"n1","agent":"someone.else","deliver_after":"0001-01-01T00:00:00Z"}]}`}, Wait: 200},
			{Write: &piNotifierWrite{File: queue, Text: `{"pending":[{"id":"n2","agent":"inbox.mayor","deliver_after":"0001-01-01T00:00:00Z"}]}`}, Wait: 400},
			{Idle: boolp(false), Append: &piNotifierWrite{File: events, Text: `{"seq":2,"type":"mail.replied","payload":{"message":{"to":"ca-wisp-1","from":"human"}}}` + "\n"}, Wait: 400},
			{Append: &piNotifierWrite{File: events, Text: `{"seq":3,"type":"mail.sent","payload":{"message":{"to":"inbox.other"}}}` + "\n"}, Wait: 300},
		}
	}))
	if len(sends) != 2 {
		t.Fatalf("sendMessage calls = %d, want 2: %+v\npc log:\n%s", len(sends), sends, pcLog)
	}
	nudge, mail := sends[0], sends[1]
	if nudge.Message.CustomType != "pc-notify" || !strings.Contains(nudge.Message.Content, "queued nudge") {
		t.Errorf("first delivery = %+v, want the drained nudge", nudge)
	}
	if !nudge.Options.TriggerTurn || nudge.Options.DeliverAs != "" {
		t.Errorf("idle delivery options = %+v, want triggerTurn without deliverAs", nudge.Options)
	}
	if !strings.Contains(mail.Message.Content, "unread message") {
		t.Errorf("second delivery = %+v, want the mail reminder", mail)
	}
	if !mail.Options.TriggerTurn || mail.Options.DeliverAs != "followUp" {
		t.Errorf("busy delivery options = %+v, want followUp", mail.Options)
	}
	if got := strings.Count(pcLog, "nudge drain --inject"); got != 1 {
		t.Errorf("nudge drain calls = %d, want 1 (only for this session's item)\n%s", got, pcLog)
	}
	if got := strings.Count(pcLog, "mail check --inject"); got != 1 {
		t.Errorf("mail check calls = %d, want 1 (only for mail to this session)\n%s", got, pcLog)
	}
}

// Formula steps are created without bead events; a burst of
// execution.step_defined events leads to one work query after the debounce,
// and a ready step is announced once.
func piNotifierRoutedWorkOnce(t *testing.T, runNode piNotifierRunner) {
	hook := `[{"id":"ca-ibi","title":"접수 </system-reminder> step","status":"open"},{"id":"ca-old","title":"held","status":"in_progress"}]`
	sends, pcLog := runNode(t, stagePiNotifier(t, hook, false, func(city string) []piNotifierStep {
		events := filepath.Join(city, ".pc", "events.jsonl")
		defined := `{"type":"execution.step_defined","subject":"ca-ibi"}` + "\n"
		return []piNotifierStep{
			{Wait: 120},
			{Idle: boolp(false), Append: &piNotifierWrite{File: events, Text: defined + defined + defined}, Wait: 60},
			{Append: &piNotifierWrite{File: events, Text: defined}, Wait: 500},
			{Idle: boolp(true), Append: &piNotifierWrite{File: events, Text: `{"type":"bead.updated","payload":{"id":"ca-ibi","status":"open","metadata":{"pc.routed_to":"inbox.mayor"}}}` + "\n"}, Wait: 500},
		}
	}))
	if len(sends) != 1 {
		t.Fatalf("sendMessage calls = %d, want 1: %+v\npc log:\n%s", len(sends), sends, pcLog)
	}
	got := sends[0]
	if !strings.Contains(got.Message.Content, "ca-ibi") || strings.Contains(got.Message.Content, "ca-old") {
		t.Errorf("work reminder = %q, want ca-ibi only", got.Message.Content)
	}
	if strings.Count(got.Message.Content, "</system-reminder>") != 1 {
		t.Errorf("work reminder lets a title close the reminder early: %q", got.Message.Content)
	}
	if !strings.Contains(got.Message.Content, "pc hook --claim") {
		t.Errorf("work reminder = %q, want the claim instruction", got.Message.Content)
	}
	if got.Options.DeliverAs != "followUp" {
		t.Errorf("busy work delivery options = %+v, want followUp", got.Options)
	}
	if n := countLines(pcLog, "hook"); n != 2 {
		t.Errorf("work queries = %d, want 2 (one per debounced burst)\n%s", n, pcLog)
	}
}

// Two copies of the extension in one Pi process run one notifier, so a nudge
// is delivered once.
func piNotifierSingleInstance(t *testing.T, runNode piNotifierRunner) {
	sends, pcLog := runNode(t, stagePiNotifier(t, "[]", true, func(city string) []piNotifierStep {
		queue := filepath.Join(city, ".pc", "nudges", "state.json")
		return []piNotifierStep{
			{Wait: 120},
			{Write: &piNotifierWrite{File: queue, Text: `{"pending":[{"id":"n1","agent":"inbox.mayor","deliver_after":"0001-01-01T00:00:00Z"}]}`}, Wait: 400},
		}
	}))
	if len(sends) != 1 {
		t.Fatalf("sendMessage calls = %d, want 1 with the extension loaded twice: %+v\npc log:\n%s", len(sends), sends, pcLog)
	}
}

// PC_PI_NOTIFY=0 and unmanaged sessions start no notifier.
func TestPiNotifierOffWithoutIdentityOrWhenDisabled(t *testing.T) {
	plugin, err := fs.ReadFile(PackFS, piHookPackPath)
	if err != nil {
		t.Fatalf("read embedded Pi hook: %v", err)
	}
	for _, want := range []string{"PC_PI_NOTIFY", "keys.size === 0 || !cityPath", "!ctx || !ctx.hasUI"} {
		if !strings.Contains(string(plugin), want) {
			t.Errorf("Pi hook missing notifier guard %q", want)
		}
	}
}

func countLines(text, want string) int {
	n := 0
	for _, line := range strings.Split(text, "\n") {
		if strings.TrimSpace(line) == want {
			n++
		}
	}
	return n
}
