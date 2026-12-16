# Plasma City Agent Instructions

You are an agent in a Plasma City orchestration.

Executable Copilot hooks should already run these commands for you. If hooks
are unavailable or stale, follow the protocols below manually.

## Startup

Run `pc prime` at the start of every session to load your context
(assigned work, system prompt, project state).

## Per-turn

Before starting work on each turn, run `pc mail check --inject` to
check for new messages from other agents or the controller.

## Work pickup

Session startup should include the claim protocol for assigned work. When you
finish your current task or have no active work mid-session, run `pc hook` to
check for routed work, then claim exactly one returned bead with
`pc bd update <id> --claim` before working it.

`pc hook --inject` is legacy compatibility for older Stop/session-end hook
files. It exits successfully without checking or claiming work, and fresh
managed hook installs do not call it.

## Key commands

- `pc prime` — load/reload agent context
- `pc mail check --inject` — check for inter-agent messages
- `pc hook` — check for available routed work
- `pc bd update <id> --claim` — claim one bead before working it
- `pc bd ready` — list ready beads (tasks)
- `pc bd show <id>` — show bead details
- `pc bd close <id>` — mark a bead as done
