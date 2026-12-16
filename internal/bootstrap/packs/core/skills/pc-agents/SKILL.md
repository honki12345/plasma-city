---
name: pc-agents
description: Managing agents — list, peek, nudge, suspend, drain
---

# Agent Management

Agents are the workers in a Plasma City workspace. Each runs in its own
session (a Rex terminal block by default; herdr tab, subprocess, etc).

## Adding agents

```
pc agent add --name <name>             # Scaffold agents/<name>/prompt.template.md
pc agent add --name <name> --dir <rig> # Scaffold a rig-scoped agent.toml
pc agent add --name <name> --prompt-template <file>
```

## Sessions from templates

Every configured template can now spawn sessions directly.

For cities migrating off the old multi-instance model, see
`engdocs/archive/migrations/remove-agent-multi-migration.md`.

Use the session commands directly:

```
pc session new <template>              # Create and attach to a new session
pc session new <template> --no-attach  # Create a detached background session
pc session suspend <id-or-template>    # Suspend a session
pc session close <id-or-template>      # Close a session permanently
pc session kill <name>                 # Force-kill an agent session
pc session nudge <name> <message...>   # Send text to a running agent session
pc session logs <name>                 # Show session logs for an agent
```

When multiple sessions exist for the same template, use the session ID.

## Pools

Pools still control controller-managed worker capacity. Pool `max`
limits pool-managed workers, not manually created interactive sessions.

## Lifecycle

```
pc agent suspend <name>                # Suspend agent (reconciler skips it)
pc agent resume <name>                 # Resume a suspended agent
```

## Runtime

```
pc runtime drain <name>                # Signal agent to wind down gracefully
pc runtime undrain <name>              # Cancel drain
pc runtime drain-check <name>          # Check if agent has been drained
pc runtime drain-ack <name>            # Acknowledge drain (agent confirms exit)
pc runtime request-restart             # Request graceful restart (reads PC_AGENT env)
```
