// Plasma City hooks for Pi Coding Agent.
// Installed by pc into {workDir}/.pi/extensions/pc-hooks.js
// Managed by `pc hooks install`; put custom Pi hooks in separate extension
// files so upgrades can replace this file safely.
//
// Pi 0.70+ extension API uses a factory function and pi.on(...)
// subscriptions. Keep this file as .js for existing Plasma City provider args
// and auto-discovery paths.
//
// Events:
//   session_start    → pc prime --hook (load context side effects)
//   session_compact  → pc prime --hook + pc handoff --auto "context cycle"
//   before_agent_start → pc hook --inject + queued nudges + unread mail
//   session_start..session_shutdown → live notifier (see below)
//
// Live notifier. Claude Code receives queued nudges and unread mail only at
// UserPromptSubmit, and an idle Claude session is woken by pc typing into its
// terminal. Pi can do better from inside the process: while the session is
// open the notifier watches the city's nudge queue file and event log (plain
// stat polling, no pc calls while nothing changes) and, when something for
// this session shows up, drains it and hands it to Pi with pi.sendMessage:
//   - idle → triggerTurn starts a turn right away;
//   - busy → deliverAs "followUp" delivers it when the current run ends.
// It reacts to: a queued nudge for this session (pc session nudge/submit,
// sling --nudge, mail --notify, nudge-on-route), mail sent or replied to this
// session (the dashboard reply path queues no nudge), and work routed to this
// agent (bead events carrying pc.routed_to, and formula steps whose creation
// emits only execution.step_defined), checked with `pc hook`.
// Queue claims are atomic, so the runtime nudge poller and this notifier
// never deliver the same nudge twice. PC_PI_NOTIFY=0 turns it off.

const { execFile, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const PC_PI_HOOK_VERSION = 10;
const NOTIFY_CUSTOM_TYPE = "pc-notify";
const NOTIFY_INTERVAL_MS = envInt("PC_PI_NOTIFY_INTERVAL_MS", 1000);
const NOTIFY_WORK_DEBOUNCE_MS = envInt("PC_PI_NOTIFY_WORK_DEBOUNCE_MS", 2000);
const NOTIFY_MAX_EVENT_READ = 4 * 1024 * 1024;
const NOTIFIER_GLOBAL = Symbol.for("plasma-city.pi-notifier");
const PATH_PREFIX =
  `/opt/homebrew/bin:/usr/local/bin:${process.env.HOME}/go/bin:${process.env.HOME}/.local/bin:`;
let mirrorTempCounter = 0;
// `pc prime --hook` writes the session's startup context to stdout. pi has no
// session_start hook surface that can inject into the model's context, so the
// SessionStart output is parked here and drained into the system prompt by the
// next before_agent_start. Dropping it would consume auto-handoff mail (pc
// archives it once the write succeeds) without ever delivering it.
let pendingPrimeContext = "";

function run(args, cwd, extraEnv = {}) {
  try {
    return execFileSync("pc", args, {
      cwd: cwd || process.cwd(),
      encoding: "utf-8",
      timeout: 30000,
      stdio: ["ignore", "pipe", "inherit"],
      env: {
        ...process.env,
        ...extraEnv,
        PATH: PATH_PREFIX + (process.env.PATH || ""),
      },
    }).trim();
  } catch (err) {
    logRunFailure(args, cwd, err);
    return "";
  }
}

function logRunFailure(args, cwd, err) {
  try {
    const detail =
      (err && (err.code || err.signal || err.message)) || "unknown error";
    console.error(
      "pc-hooks run:",
      `pc ${args.join(" ")}`,
      "cwd",
      cwd || process.cwd(),
      "failed:",
      detail,
    );
  } catch {
    // Keep Pi hooks non-fatal even if stderr is unavailable.
  }
}

function safeSessionID(sessionID) {
  // Keep this filename contract in sync with safePiSessionID in
  // internal/sessionlog/pi_reader.go.
  return String(sessionID || "").replace(/[^A-Za-z0-9_.-]/g, "_");
}

function mirrorTempPath(dst) {
  mirrorTempCounter += 1;
  return `${dst}.tmp.${process.pid}.${Date.now()}.${mirrorTempCounter}`;
}

function sessionManagerHeader(manager, cwd) {
  try {
    const header = manager.getHeader && manager.getHeader();
    if (header && typeof header === "object") {
      return { ...header, cwd: header.cwd || cwd };
    }
  } catch {
    // Continue to the fallback header below.
  }
  return {
    type: "session",
    version: 3,
    id: manager.getSessionId && manager.getSessionId(),
    timestamp: new Date().toISOString(),
    cwd,
  };
}

function providerSessionEnv(ctx) {
  const sessionID = ctx?.sessionManager?.getSessionId?.() || "";
  const env = { PC_PROVIDER_SESSION_ID_REQUIRED: "pi" };
  if (!sessionID) {
    return env;
  }
  env.PC_PROVIDER_SESSION_ID = String(sessionID);
  return env;
}

// pc identifies a managed hook invocation by PC_MANAGED_SESSION_HOOK and
// routes on PC_HOOK_EVENT_NAME, exactly as the claude settings.json hook does.
// Without both, `pc prime --hook` cannot tell that pc already delivered the
// startup prompt inline and re-emits the entire prompt on top of it.
function hookEnv(ctx, eventName) {
  return {
    ...providerSessionEnv(ctx),
    PC_MANAGED_SESSION_HOOK: "1",
    PC_HOOK_EVENT_NAME: eventName,
  };
}

function mirrorTranscript(ctx) {
  const exportDir = process.env.PC_PI_TRANSCRIPT_DIR || "";
  const manager = ctx && ctx.sessionManager;
  if (!exportDir || !manager) {
    return;
  }
  let tmp = "";
  try {
    const cwd = (manager.getCwd && manager.getCwd()) || ctx.cwd || process.cwd();
    const sessionID = safeSessionID(manager.getSessionId && manager.getSessionId());
    if (!sessionID) {
      return;
    }
    fs.mkdirSync(exportDir, { recursive: true });
    const dst = path.join(exportDir, `${sessionID}.jsonl`);
    tmp = mirrorTempPath(dst);
    const sessionFile = manager.getSessionFile && manager.getSessionFile();
    if (sessionFile && fs.existsSync(sessionFile)) {
      fs.copyFileSync(sessionFile, tmp);
      fs.renameSync(tmp, dst);
      return;
    }
    const header = sessionManagerHeader(manager, cwd);
    const entries = manager.getEntries ? manager.getEntries() : [];
    const lines = [header, ...entries].map((entry) => JSON.stringify(entry));
    fs.writeFileSync(tmp, `${lines.join("\n")}\n`, "utf8");
    fs.renameSync(tmp, dst);
  } catch (err) {
    if (tmp) {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        // Keep the original mirror error as the useful diagnostic.
      }
    }
    try {
      console.error(
        "pc-hooks mirrorTranscript:",
        err && err.message ? err.message : String(err),
      );
    } catch {
      // Keep Pi hooks non-fatal even if stderr is unavailable.
    }
  }
}

function envInt(name, fallback) {
  const raw = String(process.env[name] || "").trim();
  if (!raw) {
    return fallback;
  }
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

// runAsync is the notifier's pc runner. It never blocks Pi's event loop (the
// TUI keeps rendering while pc works) and never writes to the terminal.
// Exit status is not an error here: `pc hook` exits 1 when there is no work.
function runAsync(args, cwd) {
  return new Promise((resolve) => {
    execFile(
      "pc",
      args,
      {
        cwd: cwd || process.cwd(),
        encoding: "utf-8",
        timeout: 60000,
        maxBuffer: 8 * 1024 * 1024,
        env: { ...process.env, PATH: PATH_PREFIX + (process.env.PATH || "") },
      },
      (err, stdout) => {
        resolve({ ok: !err, stdout: String(stdout || "").trim() });
      },
    );
  });
}

function notifierIdentityKeys() {
  const keys = new Set();
  for (const name of ["PC_ALIAS", "PC_AGENT", "PC_SESSION_ID", "PC_SESSION_NAME"]) {
    const value = String(process.env[name] || "").trim();
    if (value) {
      keys.add(value);
    }
  }
  return keys;
}

function notifierCityPath(cwd) {
  for (const name of ["PC_CITY_PATH", "PC_CITY"]) {
    const value = String(process.env[name] || "").trim();
    if (value && path.isAbsolute(value) && fs.existsSync(path.join(value, ".pc"))) {
      return value;
    }
  }
  let dir = path.resolve(cwd || process.cwd());
  for (;;) {
    if (fs.existsSync(path.join(dir, ".pc", "events.jsonl"))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      return "";
    }
    dir = parent;
  }
}

function stripReminderTags(text) {
  return String(text || "").replace(/<\/?\s*system-reminder\s*>/gi, "");
}

function parseTime(value) {
  const ms = Date.parse(String(value || ""));
  return Number.isFinite(ms) ? ms : 0;
}

// createNotifier starts the live notifier for one Pi session. It returns null
// when the session is not a managed city session (no identity or no city).
function createNotifier(pi, ctx) {
  if (String(process.env.PC_PI_NOTIFY || "").trim() === "0" || NOTIFY_INTERVAL_MS === 0) {
    return null;
  }
  if (!ctx || !ctx.hasUI) {
    return null;
  }
  // Pi can load this file twice in one process (provider args `-e <path>`
  // plus project auto-discovery of the same file). One notifier per process
  // is enough; a second would deliver every notification twice.
  const active = globalThis[NOTIFIER_GLOBAL];
  if (active && !active.stopped) {
    return null;
  }
  const keys = notifierIdentityKeys();
  const cityPath = notifierCityPath(ctx.cwd);
  if (keys.size === 0 || !cityPath) {
    return null;
  }
  const routeKeys = new Set(keys);
  const template = String(process.env.PC_TEMPLATE || "").trim();
  if (template) {
    routeKeys.add(template);
  }
  const sessionID = String(process.env.PC_SESSION_ID || "").trim();
  const queueFile = path.join(cityPath, ".pc", "nudges", "state.json");
  const eventsFile = path.join(cityPath, ".pc", "events.jsonl");
  const logFile = String(process.env.PC_PI_NOTIFY_LOG || "").trim();

  let latestCtx = ctx;
  let stopped = false;
  let pumping = false;
  let queueSig = "";
  let nudgeDueAt = 0;
  let wantNudge = false;
  let wantMail = false;
  let workDueAt = 0;
  let lastMailText = "";
  const announcedWork = new Set();
  const events = { ino: 0, offset: 0, partial: "" };

  function log(line) {
    if (!logFile) {
      return;
    }
    try {
      fs.appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`);
    } catch {
      // Logging is diagnostic only.
    }
  }

  // Start reading the event log at its current end: history before this
  // session started is the startup prompt's job, not a notification.
  try {
    const st = fs.statSync(eventsFile);
    events.ino = st.ino;
    events.offset = st.size;
  } catch {
    // No event log yet; the first one that appears is read from the start.
  }

  function itemIsMine(item) {
    if (!item || typeof item !== "object") {
      return false;
    }
    if (keys.has(String(item.agent || "").trim())) {
      return true;
    }
    return Boolean(sessionID) && String(item.session_id || "").trim() === sessionID;
  }

  function scanQueue(now) {
    let st;
    try {
      st = fs.statSync(queueFile);
    } catch {
      return;
    }
    const sig = `${st.ino}:${st.size}:${st.mtimeMs}`;
    if (sig === queueSig && !(nudgeDueAt && now >= nudgeDueAt)) {
      return;
    }
    queueSig = sig;
    nudgeDueAt = 0;
    let state;
    try {
      state = JSON.parse(fs.readFileSync(queueFile, "utf8"));
    } catch {
      return;
    }
    for (const item of Array.isArray(state && state.pending) ? state.pending : []) {
      if (!itemIsMine(item)) {
        continue;
      }
      const due = parseTime(item.deliver_after);
      if (due <= now) {
        wantNudge = true;
      } else if (!nudgeDueAt || due < nudgeDueAt) {
        nudgeDueAt = due;
      }
    }
  }

  function readNewEventLines() {
    let st;
    try {
      st = fs.statSync(eventsFile);
    } catch {
      return [];
    }
    if (st.ino !== events.ino || st.size < events.offset) {
      // Rotated or truncated: the live file is new, read it from the start.
      events.ino = st.ino;
      events.offset = 0;
      events.partial = "";
    }
    if (st.size === events.offset) {
      return [];
    }
    if (st.size - events.offset > NOTIFY_MAX_EVENT_READ) {
      events.offset = st.size - NOTIFY_MAX_EVENT_READ;
      events.partial = "";
    }
    const length = st.size - events.offset;
    const buf = Buffer.alloc(length);
    let fd;
    try {
      fd = fs.openSync(eventsFile, "r");
      fs.readSync(fd, buf, 0, length, events.offset);
    } catch {
      return [];
    } finally {
      if (fd !== undefined) {
        try {
          fs.closeSync(fd);
        } catch {
          // Ignore close failures on a read-only handle.
        }
      }
    }
    events.offset = st.size;
    const text = events.partial + buf.toString("utf8");
    const lines = text.split("\n");
    events.partial = lines.pop() || "";
    return lines;
  }

  function scanEvents(now) {
    for (const line of readNewEventLines()) {
      if (!line.trim()) {
        continue;
      }
      let ev;
      try {
        ev = JSON.parse(line);
      } catch {
        continue;
      }
      const type = String(ev.type || "");
      const payload = ev.payload && typeof ev.payload === "object" ? ev.payload : {};
      if (type === "mail.sent" || type === "mail.replied") {
        const msg = payload.message && typeof payload.message === "object" ? payload.message : {};
        if (keys.has(String(msg.to || "").trim())) {
          wantMail = true;
          log(`event ${type} ${msg.id || ev.subject || ""} → mail`);
        }
      } else if (type === "bead.created" || type === "bead.updated") {
        const meta = payload.metadata && typeof payload.metadata === "object" ? payload.metadata : {};
        const routedTo = String(meta["pc.routed_to"] || "").trim();
        const status = String(payload.status || "").trim();
        const assignee = String(payload.assignee || "").trim();
        if (routedTo && routeKeys.has(routedTo) && status === "open" && !assignee) {
          workDueAt = now + NOTIFY_WORK_DEBOUNCE_MS;
          log(`event ${type} ${payload.id || ""} routed to ${routedTo} → work`);
        }
      } else if (type === "execution.step_defined") {
        // Formula steps are created without bead events; the step's route is
        // not in this event, so ask pc once the burst settles.
        workDueAt = now + NOTIFY_WORK_DEBOUNCE_MS;
      }
    }
  }

  async function checkWork() {
    const res = await runAsync(["hook"], latestCtx.cwd);
    if (!res.stdout) {
      return "";
    }
    let items;
    try {
      items = JSON.parse(res.stdout);
    } catch {
      return "";
    }
    const fresh = [];
    for (const item of Array.isArray(items) ? items : []) {
      const id = String((item && item.id) || "").trim();
      const status = String((item && item.status) || "open").trim();
      if (!id || status !== "open" || announcedWork.has(id)) {
        continue;
      }
      announcedWork.add(id);
      fresh.push(`- ${id}: ${stripReminderTags(item.title || "").replace(/\s+/g, " ").trim()}`);
    }
    if (fresh.length === 0) {
      return "";
    }
    return [
      "<system-reminder>",
      "Plasma City routed work to you that is ready to claim:",
      "",
      ...fresh,
      "",
      "Run `pc hook --claim` to take it, then work it as your instructions say.",
      "</system-reminder>",
    ].join("\n");
  }

  function deliver(text) {
    let idle = true;
    try {
      idle = latestCtx.isIdle ? latestCtx.isIdle() : true;
    } catch {
      idle = true;
    }
    const message = { customType: NOTIFY_CUSTOM_TYPE, content: text, display: true };
    try {
      if (idle) {
        pi.sendMessage(message, { triggerTurn: true });
      } else {
        pi.sendMessage(message, { triggerTurn: true, deliverAs: "followUp" });
      }
      log(`delivered (${idle ? "idle: new turn" : "busy: follow-up"}) ${text.length} chars`);
    } catch (err) {
      log(`deliver failed: ${err && err.message ? err.message : String(err)}`);
    }
  }

  async function pump() {
    pumping = true;
    try {
      const parts = [];
      if (wantNudge) {
        wantNudge = false;
        const res = await runAsync(["nudge", "drain", "--inject"], latestCtx.cwd);
        if (res.stdout) {
          parts.push(res.stdout);
        }
      }
      if (wantMail) {
        wantMail = false;
        const res = await runAsync(["mail", "check", "--inject"], latestCtx.cwd);
        if (res.stdout && res.stdout !== lastMailText) {
          parts.push(res.stdout);
        }
        lastMailText = res.stdout;
      }
      if (workDueAt && Date.now() >= workDueAt) {
        workDueAt = 0;
        const work = await checkWork();
        if (work) {
          parts.push(work);
        }
      }
      if (parts.length > 0 && !stopped) {
        deliver(parts.join("\n\n"));
      }
    } catch (err) {
      log(`pump failed: ${err && err.message ? err.message : String(err)}`);
    } finally {
      pumping = false;
    }
  }

  function tick() {
    if (stopped || pumping) {
      return;
    }
    const now = Date.now();
    scanQueue(now);
    scanEvents(now);
    if (wantNudge || wantMail || (workDueAt && now >= workDueAt)) {
      pump();
    }
  }

  const timer = setInterval(tick, NOTIFY_INTERVAL_MS);
  if (timer.unref) {
    timer.unref();
  }
  log(`notifier started city=${cityPath} keys=${[...keys].join(",")}`);

  const handle = {
    stopped: false,
    setContext(next) {
      if (next) {
        latestCtx = next;
      }
    },
    stop() {
      stopped = true;
      handle.stopped = true;
      clearInterval(timer);
      if (globalThis[NOTIFIER_GLOBAL] === handle) {
        delete globalThis[NOTIFIER_GLOBAL];
      }
    },
  };
  globalThis[NOTIFIER_GLOBAL] = handle;
  return handle;
}

function isNotifierRun(event) {
  return Boolean(
    event &&
      event.messageType === "custom" &&
      event.message &&
      event.message.customType === NOTIFY_CUSTOM_TYPE,
  );
}

function appendSystemPrompt(systemPrompt, additions) {
  const extras = additions.filter(Boolean);
  if (extras.length === 0) {
    return systemPrompt;
  }
  return [systemPrompt, ...extras].filter(Boolean).join("\n\n");
}

module.exports = function gascityPiExtension(pi) {
  let notifier = null;

  pi.on("session_start", (_event, ctx) => {
    pendingPrimeContext = run(["prime", "--hook"], ctx.cwd, hookEnv(ctx, "SessionStart"));
    mirrorTranscript(ctx);
    if (notifier) {
      notifier.stop();
    }
    notifier = createNotifier(pi, ctx);
  });

  pi.on("session_compact", (_event, ctx) => {
    run(["prime", "--hook"], ctx.cwd, hookEnv(ctx, "PreCompact"));
    run(["handoff", "--auto", "context cycle"], ctx.cwd);
    mirrorTranscript(ctx);
  });

  pi.on("before_agent_start", (event, ctx) => {
    if (notifier) {
      notifier.setContext(ctx);
    }
    const prime = pendingPrimeContext;
    pendingPrimeContext = "";
    const work = run(["hook", "--inject"], ctx.cwd);
    // A run the notifier started carries the nudges and mail it just drained;
    // checking again would only add seconds before the model sees them.
    const fromNotifier = isNotifierRun(event);
    const nudges = fromNotifier ? "" : run(["nudge", "drain", "--inject"], ctx.cwd);
    const mail = fromNotifier ? "" : run(["mail", "check", "--inject"], ctx.cwd);
    const systemPrompt = appendSystemPrompt(event.systemPrompt, [prime, work, nudges, mail]);
    if (systemPrompt !== event.systemPrompt) {
      return { systemPrompt };
    }
  });

  pi.on("message_end", (_event, ctx) => {
    mirrorTranscript(ctx);
  });

  pi.on("agent_end", (_event, ctx) => {
    if (notifier) {
      notifier.setContext(ctx);
    }
    mirrorTranscript(ctx);
  });

  pi.on("session_shutdown", (_event, ctx) => {
    if (notifier) {
      notifier.stop();
      notifier = null;
    }
    mirrorTranscript(ctx);
  });
};
