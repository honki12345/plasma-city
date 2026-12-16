---
name: pc-rigs
description: Managing rigs — add, list, status, suspend, resume
---

# Rig Management

A rig is a project directory registered with the city. Agents can be
scoped to rigs via the `dir` field.

## Beads

Each rig has its own `.beads/` database with a unique prefix (e.g.
`hw-` for hello-world). To create or query beads for a rig, route through
Plasma City with the rig's configured name:

```
pc bd create "title" --rig <rig-name>   # Create in rig's database
pc bd list --rig <rig-name>             # List rig's beads
```

Running `pc bd` from the city root without `--rig` targets the city-level
store only when no stronger scope signal applies. Plasma City also auto-detects
scope from a bead ID prefix, `PC_RIG`, or an enclosing rig/worktree. Use
`pc bd --city <city-path> ...` when HQ is required and `pc bd --rig
<rig-name> ...` when a rig is required. Use `pc rig list` to find configured
rig names and paths.

## Convention

The canonical location for rigs is `<city-root>/rigs/<rig-name>`. Always
use this path unless the user explicitly provides an alternative. Do not
create rigs at the city root or as siblings of the city directory.

If the user asks to create a rig but does not specify where, **ask them**
before proceeding: confirm the `rigs/` convention and offer the choice of
a custom path. Do not silently pick a location.

## Adding and listing

```
pc rig add <path>                      # Register a directory as a rig
pc rig list                            # List all registered rigs
```

## Status and inspection

```
pc rig status <name>                   # Show rig status, agents, health
pc status                              # City-wide overview (includes rigs)
```

## Suspending and resuming

```
pc rig suspend <name>                  # Suspend rig (all its agents stop)
pc rig resume <name>                   # Resume a suspended rig
```

## Restarting

```
pc rig restart <name>                  # Restart all agents in a rig
pc restart                             # Restart entire city
```
