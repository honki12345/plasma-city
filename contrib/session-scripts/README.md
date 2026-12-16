# Session Scripts (removed runtime)

These scripts were session provider scripts for Plasma City's `exec:<script>`
session provider. That provider — together with tmux, the native Kubernetes
(`k8s`) provider, `hybrid`, and `ssh:<host>` — was removed in 2026-12.
Selecting `PC_SESSION=exec:...` or `[session] provider = "k8s"` now fails with
a "not supported, use rex" error, so these scripts no longer run under `pc`.

Plasma City runs agent sessions in [Rex](../../docs/reference/rex-provider.md)
(the default; omit `[session] provider` or set it to `"rex"`). To run agents on
a remote Linux machine, install Rex Server there, keep it alive with
`loginctl enable-linger <user>`, and set `PC_REX_SERVER=ssh://user@host` on the
Plasma City host — see
[Remote execution](../../docs/reference/rex-provider.md#remote-execution).

> **Unverified:** with a remote Rex server, setup commands such as `pre_start`
> and `session_setup`, and process checks, currently still run on the local
> machine that runs Plasma City. Fixing that is out of scope for the tmux
> removal.

## Scripts kept for reference

- `pc-session-screen` — GNU screen backend for the old exec protocol.
- `pc-session-k8s` — Kubernetes backend for the old exec protocol.
- `pc-controller-k8s` — deploys the controller as a pod.
