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

## Key names

Nudges and `pc session` key sends use the familiar tmux-style key names
(`Enter`, `C-c`, `Escape`, …); the Rex provider translates them to Rex input.
This is only a naming convention — tmux itself is not used.

## See also

- [herdr Session Provider](/reference/herdr-provider) — the opt-in alternative.
- [Configuration reference](/reference/config) — `[session]` settings.
