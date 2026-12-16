---
name: pc-work
description: Finding, creating, claiming, and closing work items (beads)
---

# Work Items (Beads)

Everything in Plasma City is a bead — tasks, messages, molecules, convoys.
The `pc bd` CLI is the primary interface for bead CRUD.

## Rig-scoped beads

Each rig has its own `.beads/` database with its own ID prefix (e.g.
`fe-` for frontend, `be-` for beads). **A bead must live in the
same database as the agent that will work on it.** When you sling a bead
to a rig-scoped agent, sling operates on the agent's rig database — so
the bead must already exist there. The bead ID prefix tells you which
rig it belongs to.

Use `pc rig list` to see rig names, paths, and prefixes.

## Creating work

**Use `--rig` to create beads in the right database.** If the work will
be dispatched to a rig-scoped agent, create the bead in that agent's rig:

```
pc bd create "title" --rig frontend         # Create in frontend's db (fe- prefix)
pc bd create "title" --rig beads            # Create in beads db (be- prefix)
pc bd create "title"                        # Create in current directory's .beads/
pc bd create "title" -t bug                 # Create with type
pc bd create "title" --label priority=high  # Create with labels
```

## Finding work

```
pc bd list                                # List beads in current .beads/
pc bd list --rig <rigname>                # List beads in a specific rig
pc bd ready                               # List beads available for claiming
pc bd ready --label role:worker           # Filter by label
pc bd show <id>                           # Show bead details
pc ready                                  # Same frontier, federated over every store the city uses
```

On a city that serves a coordination class from its own `[storage]` binding,
`pc bd ready` (and `pc bd list --ready`) is refused with exit 1: it reads one
ledger and the city's ready set spans more than one. Use `pc ready` there. It
takes `--assignee`, `--unassigned`, `--metadata-field`, `--exclude-type`,
`--exclude-label`, `--sort`, `--limit`, `--include-ephemeral`, `--status` and
`--json` — not the label, parent, type or priority selectors `pc bd ready`
forwards.

## Claiming and updating

```
pc bd update <id> --claim                 # Claim a bead (sets assignee + in_progress) — races in a multi-agent city; prefer `pc hook --claim` there
pc bd update <id> --status in_progress    # Update status
pc bd update <id> --add-label <key>=<value>  # Add/update labels
pc bd update <id> --append-notes "progress..."  # Append a note (does not replace existing notes)
```

## Closing work

```
pc bd close <id>                          # Close a completed bead
pc bd close <id> --reason "done"          # Close with reason
```

## Hooks

```
pc hook [agent]                        # Show routed work for an agent (defaults to $PC_AGENT)
pc hook --claim                        # Atomically claim one routed work item onto this agent's hook
```
