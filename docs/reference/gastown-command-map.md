---
title: Gas Town → Plasma City Command Map
description: The closest `pc` or `bd` equivalent for each `gt` command, for operators migrating from Gas Town.
---
This is a closest-match map: the `gt` and `pc` CLIs have non-identical architectures, so each row gives the nearest `pc` or `bd` equivalent.

Two rules help a lot to find the closest home (`pc` or `bd`) for a command equivalent:

- the closest home is `pc` if the `gt` command is about _orchestration, sessions, routing, hooks, or runtime behavior_ 
- the closest home is `bd` if the `gt` command is really about _bead CRUD or bead content_.

See the [`pc` CLI reference](/reference/cli) and the [`bd` CLI reference](https://gastownhall.github.io/beads/cli-reference) for the full CLI surfaces, and [The six primitives](/getting-started/how-gas-city-works) for the canonical model these commands map onto.

## Workspace And Runtime

| `gt` | Closest in Plasma City | Notes |
|---|---|---|
| `gt install` | `pc init` | Plasma City uses `pc init` to create a city. |
| `gt init` | `pc rig add` or `pc init` | In Gas Town, `gt install` and `gt init` set up the workspace and its projects. Plasma City splits those duties differently — `pc init` creates the city, `pc rig add` registers a repo as a rig — so `gt init` maps to whichever half you were doing. |
| `gt rig` | `pc rig` | Near-direct mapping. |
| `gt start` | `pc start` | Starts the city under the machine-wide supervisor. |
| `gt up` | `pc start` | Same high-level intent. |
| `gt down` | `pc stop` | Stops the city's agent sessions (graceful interrupt, then force-kill); also stops Dolt and clears orphans. |
| `gt shutdown` | `pc stop` | Collapses onto the same `pc stop` as `gt down`; use `--force` for an immediate kill instead of the graceful wave. |
| `gt daemon` | `pc supervisor` | Supervisor is the canonical long-running runtime in Plasma City. |
| `gt status` | `pc status` | City-wide overview. |
| `gt dashboard` | `pc dashboard` | Same general purpose; `pc dashboard serve` still exists as the explicit form. |
| `gt doctor` | `pc doctor` | Near-direct mapping. |
| `gt config` | `pc config` plus editing `city.toml` | Plasma City config is file-first; `pc config` is mostly inspect/explain. |
| `gt disable` | `pc suspend` | Closest operational match is per-city suspension, not a system-wide Town toggle. |
| `gt enable` | `pc resume` | Resumes a suspended city. |
| `gt uninstall` | no direct equivalent | Plasma City has supervisor install/uninstall, but not a Town-style global uninstall command. |
| `gt version` | `pc version` | Direct mapping. |
| `gt completion` | no direct equivalent | Plasma City does not currently expose a matching completion command. |
| `gt help` | `pc help` | Direct mapping. |
| `gt info` | `pc version`, `pc status`, docs | No single `pc info` command. |
| `gt stale` | no direct equivalent | Closest checks are `pc version` and `pc doctor`. |
| `gt town` | split across `pc start`, `pc status`, `pc stop`, `pc supervisor` | Plasma City does not keep a separate Town namespace. |

## Configuration And Extension

| `gt` | Closest in Plasma City | Notes |
|---|---|---|
| `gt git-init` | `git init` plus `pc rig add` | Git repo setup and city registration are separate concerns in Plasma City. |
| `gt hooks` | config-driven hook install plus `pc doctor` | Plasma City does not have Town's hook-management namespace; hook install is primarily config and lifecycle driven. |
| `gt plugin` | `pc order` | Plugin-like orchestrator automation usually becomes an exec order or formula order. |
| `gt issue` | no direct equivalent | Usually replaced by bead metadata or session context, depending intent. |
| `gt account` | no direct equivalent | Provider account management is outside Plasma City's core CLI. |
| `gt shell` | no direct equivalent | Plasma City does not ship a Town-style shell integration namespace. |
| `gt theme` | no direct equivalent | Rex app settings or pack scripts are the normal path (tmux themes no longer apply). |

## Work Routing And Workflow

| `gt` | Closest in Plasma City | Notes |
|---|---|---|
| `gt sling` | `pc sling` | Direct mapping in spirit and name. |
| `gt handoff` | `pc handoff` | Near-direct mapping. |
| `gt convoy` | `pc convoy` | Near-direct mapping for convoy creation and tracking. |
| `gt hook` | `pc hook` | Same name, narrower surface: `pc hook` is work-query and hook injection behavior, not the full Town hook manager. |
| `gt ready` | `bd ready` | This stays bead-centric more than city-centric. |
| `gt done` | no single direct equivalent | In Plasma City this is usually a bead close, metadata transition, convoy action, or formula step. |
| `gt unsling` | no direct equivalent | Usually replaced by bead edits plus re-routing with `bd` and `pc sling`. |
| `gt formula` | `pc formula list/show/cook/version-check`, `pc sling --formula`, `pc order` | `pc formula` manages formulas (list, show, cook, version-check — `version-check` detects whether the on-disk formula file changed after a bead was cooked from it). `pc sling --formula` dispatches a v2 formula as a workflow (a v1 formula materializes as a wisp). |
| `gt mol` | `pc formula cook`, `bd mol ...` | `pc formula cook` creates workflows (v2) (or molecules under the v1 materialization); `bd` handles bead-level operations. |
| `gt mq` | no direct generic `pc` command | Gastown-style merge queue behavior lives in the pack and formulas, not a generic platform namespace. |
| `gt gate` | `pc wait`; formula `[steps.gate]` | Durable waits are the closest platform concept. Formulas also carry gates natively — a step-level `[steps.gate]` (types such as `gh:run`, `gh:pr`, `timer`, `human`, `mail`) or `[[compose.gate]]` rules — the closer match when migrating molecule workflows. See [Steps](/reference/specs/formula-spec-v2#13-steps). |
| `gt park` | `pc wait` | Same underlying idea: stop and resume around a dependency or gate. |
| `gt resume` | `pc wait ready`, `pc session wake`, `pc mail check` | Depends on whether the action is a parked wait, sleeping session, or handoff/mail resume. |
| `gt synthesis` | partial: `pc converge`, formulas, convoys | No one-command parity. |
| `gt orphans` | no direct generic command | In Plasma City this is usually pack logic plus witness/refinery formulas and bead inspection. |
| `gt release` | mostly `bd` state edits | No single `pc release` command. |

## Sessions, Roles, And Agents

| `gt` | Closest in Plasma City | Notes |
|---|---|---|
| `gt agents` | `pc session` plus `pc status` | Session management is generic in Plasma City; not a Town-specific agent switcher. |
| `gt session` | `pc session` | Same broad idea, but not polecat-specific. |
| `gt crew` | `city.toml` agents plus `pc session` | Crew is a pack convention, not a first-class platform command family. |
| `gt polecat` | Gastown pack `polecat` agent plus `pc status` / `pc session` / `pc sling` | No dedicated top-level platform namespace. |
| `gt witness` | Gastown pack `witness` agent plus `pc session` / `pc status` | No dedicated top-level platform namespace. |
| `gt refinery` | Gastown pack `refinery` agent plus `pc session` / `pc status` | No dedicated top-level platform namespace. |
| `gt mayor` | Gastown pack `mayor` agent plus `pc session attach mayor` / `pc status` | Managed as a configured agent, not a baked-in command family. |
| `gt deacon` | Gastown pack `deacon` agent plus `pc session`, `pc status`, orchestrator behavior | In Plasma City, much of what deacon does lives in the orchestrator/supervisor. |
| `gt boot` | Gastown pack `boot` agent | Same pattern as other role agents. |
| `gt dog` | usually `pc order`, sometimes a pack-owned `dog` pool | Dog-like helpers are exec orders shipped by the builtin core pack, or a pack-owned dog pool (e.g. the Gastown pack's `dog`). |
| `gt role` | `pc config explain`, `pc session list`, prompt/config inspection | Role is not a first-class platform concept. |
| `gt callbacks` | no direct equivalent | Callback behavior is folded into runtime, hooks, waits, and orders. |
| `gt cycle` | no direct generic command | Closest equivalents are Rex app navigation or pack-specific session UX. |
| `gt namepool` | config-only today | Plasma City supports namepool files in config, but does not expose a top-level `pc namepool` command. |
| `gt worktree` | `work_dir`, `pre_start`, `git worktree`, pack scripts | Worktree behavior is explicit config and script wiring, not a generic `pc worktree` namespace. |

## Communication And Nudges

| `gt` | Closest in Plasma City | Notes |
|---|---|---|
| `gt mail` | `pc mail` | Near-direct mapping. |
| `gt nudge` | `pc session nudge` | Use `pc session nudge <target> "msg"` to send messages to a live session. The `pc nudge` subcommand only exposes deferred-delivery controls (`drain`, `drop`, `status`, `poll`); it does not accept a positional `<target> "msg"` form. |
| `gt peek` | `pc session peek` | Near-direct mapping. |
| `gt broadcast` | no single direct equivalent | Usually modeled as `pc mail send` to a group or multiple explicit targets. |
| `gt notify` | no direct equivalent | Notification policy is not a top-level platform command family. |
| `gt dnd` | no direct equivalent | Closest behavior usually lives in mail or local workflow policy. |
| `gt escalate` | no direct equivalent | Model escalations with beads, mail, orders, or pack-specific workflow. |
| `gt whoami` | no direct equivalent | Identity is explicit in config, session metadata, and `PC_*` env rather than a dedicated CLI. |

## Beads, Events, And Diagnostics

| `gt` | Closest in Plasma City | Notes |
|---|---|---|
| `gt bead` | mostly `bd` | Bead CRUD is still primarily the bead tool's job. |
| `gt cat` | mostly `bd` | Same rule: bead content inspection is bead-centric. |
| `gt show` | mostly `bd` | Use the bead tool for detailed bead state/content. |
| `gt close` | mostly `bd close` | Still bead-centric. |
| `gt commit` | `git commit` | Plasma City does not wrap commit the way Town does. |
| `gt activity` | `pc event emit` and `pc events` | Same basic event/logging space. |
| `gt trail` | `pc events`, `pc session peek`, `pc session logs` | No one-command parity. |
| `gt feed` | `pc events` | Closest live system feed. |
| `gt log` | `pc events` or `pc supervisor logs` | Depends on whether you want event history or runtime logs. |
| `gt audit` | partial: `pc events`, `pc graph`, `bd` queries | No single audit namespace equivalent. |
| `gt checkpoint` | no direct equivalent | Session durability lives in the runtime and bead/session model rather than a user-facing checkpoint CLI. |
| `gt patrol` | no direct equivalent | Patrol behavior is generally modeled with orders plus formulas. |
| `gt migrate-agents` | `pc migration` | Same general migration/upgrade bucket. |
| `gt prime` | `pc prime` | Direct mapping. |
| `gt costs` | no direct equivalent | No matching top-level cost accounting command today. |
| `gt seance` | no direct equivalent | Plasma City has resume and session metadata, but not a seance command. |
| `gt thanks` | no direct equivalent | No matching command. |

## Practical Translation Rule

If you are unsure where a `gt` command went, ask this in order:

1. Is it now just `pc` with nearly the same name?
2. Is it really a bead operation that should stay in `bd`?
3. Is it no longer a special command because Plasma City moved that behavior into config, orders, waits, formulas, or orchestrator logic?
