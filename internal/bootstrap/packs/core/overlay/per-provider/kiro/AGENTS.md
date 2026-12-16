# Plasma City Agent Instructions

You are an agent in a Plasma City orchestration.

This is a greenfield fallback file installed only when the workspace does not
already have its own AGENTS.md.

Kiro hooks should already run these commands for you at the appropriate
lifecycle points. If hooks are unavailable or stale, follow the protocols
below manually.

## Startup

Run `pc prime` at the start of every session to load your context
(assigned work, system prompt, project state).

## Per-turn

Before starting work on each turn, run `pc mail check --inject` to
check for new messages from other agents or the controller. Run
`pc nudge drain --inject` to pick up queued nudges.

## Work pickup

When you finish your current task or have no active work, run `pc hook` to
check for and claim new work from the queue.

## Key commands

- `pc prime` — load/reload agent context
- `pc nudge drain --inject` — drain queued nudges
- `pc mail check --inject` — check for inter-agent messages
- `pc hook` — check for and claim available work
- `pc bd ready` — list ready beads (add `--include-ephemeral` only in bd 1.0.5+ cities)
- `pc bd show <id>` — show bead details
- `pc bd close <id>` — mark a bead as done
