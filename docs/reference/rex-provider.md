---
title: "Rex Session Provider"
---

[Rex](https://www.superlogical.com/rex) is Superlogical's terminal
multiplexer. It is Plasma City's **default** session runtime and the fallback:
every agent session that is not routed to ACP, herdr, subprocess, or t3bridge
runs in Rex. tmux, Kubernetes (`k8s`), `hybrid`, `exec:<script>`, `ssh:<host>`,
and pack-declared `[runtimes.<name>]` runtimes were removed in 2026-12;
selecting any of them fails with a "not supported, use rex" error.

## Model

- One Rex session per city, labeled `PC <city>`.
- One window (tab) per city session holding one terminal block per agent.
- The provider talks to an **already-running** Rex server through the `rex`
  CLI's JSON API with `REX_AUTOSTART=0` on every call. Plasma City never
  starts, stops, or reconfigures the Rex server. When no server answers,
  agents do not start and the error tells you to start Rex.
- Ownership is by recorded ID only: the provider remembers the session and
  block IDs it created (in the city's provider state dir) and never reads,
  types into, or closes your own Rex sessions.

## Install

### macOS

Install the Rex app so it lives at `/Applications/Rex.app`, open it, and keep
it running. Plasma City uses the CLI that ships inside the app bundle:

```
/Applications/Rex.app/Contents/Helpers/Rex Server.rex/Contents/MacOS/rex
```

Set `PC_REX_BIN` if your `rex` CLI lives somewhere else.

### Linux

Install Rex Server with the official script or your package manager — see
[Installing on Linux](https://www.superlogical.com/rex/docs/linux/installation).
Make sure a server is running for the user that runs `pc` (for example with
`rex server install` on systemd hosts).

## Configuration

Nothing is required: Rex is the default, so you can omit the `[session]`
`provider` line. Writing it out is equivalent:

```toml
[session]
provider = "rex"   # optional; rex is the default
```

`PC_SESSION=rex` selects it for one process without editing `city.toml`.

| Environment variable | Meaning |
|---|---|
| `PC_REX_BIN` | Path to the `rex` CLI. Default: the CLI inside `/Applications/Rex.app`. |
| `PC_REX_SERVER` | Rex server address. Passed to the CLI as `REX_SERVER`. Empty uses the CLI's own discovery of your local server. |

## Watching and attaching

`pc session attach <name>` focuses the agent's block in the Rex app instead of
taking over your terminal. Open the Rex app (or any Rex client) to watch, type
into, or scroll an agent. There is no `tmux attach` / `Ctrl-b d` step.

## Remote execution

The old `ssh:<host>`, `k8s`, `hybrid`, and `exec:<script>` runtimes are gone.
To run agents on a remote Linux machine, use a remote Rex server:

1. Install Rex Server on the remote Linux machine
   ([installation](https://www.superlogical.com/rex/docs/linux/installation)).
   `rex` must be on the `PATH` for SSH logins, or in `~/.local/bin`.
2. Keep the user's server alive after logout:

   ```bash
   loginctl enable-linger <user>
   ```

3. On the machine that runs Plasma City, point the Rex runtime at it:

   ```bash
   export PC_REX_SERVER=ssh://user@host
   ```

   The Rex runtime passes this to the `rex` CLI as `REX_SERVER`. The address
   form is `ssh://[USER@]HOST[:PORT][/SOCKET]`; Rex uses your own `ssh`, keys,
   and config. See Rex's
   [Remote Access](https://www.superlogical.com/rex/docs/linux/remote-access)
   docs.

> **Unverified.** With a remote server, setup commands such as `pre_start` and
> `session_setup`, and process-liveness checks, currently still run **locally**
> — on the machine that runs Plasma City, not on the remote host. Fixing this
> is out of scope for the tmux removal.

## Dialogs that wait for you

When an agent stops on a dialog, Plasma City reports it as a **pending
interaction** (`GET /v0/city/{city}/session/{id}/pending`, the dashboard's
*needs you* badge on the Agents page) and lets you answer it remotely
(`POST .../session/{id}/respond`, the dashboard's *Approve* / *Deny*
buttons).

- **The program says what is pending.** Rex keeps the newest
  [Program Status Protocol](https://www.superlogical.com/rex/docs/build/program-status)
  (OSC 7501) report of each tab. A `state=blocked` report made by the tab's
  current program is reported as pending: `kind=permission` as an
  `approval`, `kind=question` as a `question`, `kind=auth` as `auth`, with the
  report's message as the prompt. A stale report left by a program that has
  since exited is ignored. With no report, a selector at the bottom of the
  tab still counts as a pending question.
- **Answers pick options by label, never by position:**
  - `approve` picks `Yes`, or `Trust (this session only)` on Pi's
    project-trust prompt (trust is granted for that run only; Pi's
    `trust.json` is not changed);
  - `deny` picks `No`, `Do not trust (this session only)` or `Cancel`;
  - `{"action": "select", "text": "<option label>"}` picks any option;
  - a text input takes `{"action": "text", "text": "…"}`.

  The cursor is moved to the option and checked on screen before Enter is
  pressed; if no single option matches, nothing is sent. Pass the
  `request_id` you got from `pending`: if another dialog is showing by then,
  the answer is refused instead of landing on it. A login (`auth`) is never
  answered remotely; answer it in the Rex app.
- While something is pending, nudges are refused (typing into a dialog could
  pick one of its options); `--delivery=wait-idle` queues them until it is
  answered.

**Pi.** Pi reports every dialog it opens over OSC 7501. It has no per-tool
permission prompt. The dialogs it can open are its startup *Trust project
folder?* prompt — which Plasma City's Pi agents skip by running with
`--approve` (`args_append = ["--approve"]`) — a *Session cwd does not exist*
prompt when a resumed session's folder is gone, a provider login, and
whatever selectors or inputs Pi extensions open. With `--approve`, a Pi
agent normally never waits on a dialog.

## Interrupting a Pi turn

`pc session submit <id> "…" --intent interrupt_now` (and the dashboard's
*Stop* followed by a new message) on a Pi agent stops the agent, removes the
interrupted turn from Pi's session transcript, starts Pi again in the same
tab on the same session, and delivers only the new message. The interrupted
request is not answered afterwards. This takes about as long as a Pi start
(tens of seconds); Pi has no in-place cancel that would make the next message
safe to type.

## Idle sleep

Rex reports activity but not whether you are looking at a tab, so the Rex
runtime supports **time-based idle sleep only**:

- An agent's last activity is the newer of its last OSC 7501 report
  (`working` counts as active right now) and the last change of its screen.
  `sleep_after_idle` counts from there. A sleeping agent's tab is closed and
  its session wakes again on demand (work, a message, `pc session pin`).
- **Whether you are watching is not detected.** Rex does not always assign a
  tab you merely have open to your client, so Plasma City cannot tell an
  agent you are reading from an abandoned one.
- Because of that, idle sleep applies to **non-interactive agents**
  (`attach = false`) only. For interactive agents (the default) it is turned
  off and `pc config explain` shows `interactive_capability_insufficient`;
  `[session_sleep]` interactive values have no effect on Rex.
- Pool workers whose prompt runs `pc hook --claim --drain-ack` already end
  themselves when there is no work; idle sleep is for agents that stay up
  between turns.
- Recommended: `sleep_after_idle = "30m"` for background Pi agents
  (`attach = false`), the same as `[session_sleep] non_interactive`. Go no
  lower than `"10m"`: a long tool call can leave the screen quiet for minutes,
  and Pi reports `working` only while its run is active. Use `"off"` for
  agents you want to keep warm.

```toml
[session_sleep]
non_interactive = "30m"

[[agent]]
name = "worker"
provider = "pi"
attach = false
sleep_after_idle = "30m"   # per agent, overrides [session_sleep]
```

## Key names

Nudges and `pc session` key sends use the familiar tmux-style key names
(`Enter`, `C-c`, `Escape`, …); the Rex provider translates them to Rex input.
This is only a naming convention — tmux itself is not used.

## See also

- [herdr Session Provider](/reference/herdr-provider) — the opt-in alternative.
- [Configuration reference](/reference/config) — `[session]` settings.
