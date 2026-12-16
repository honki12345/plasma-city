---
name: pc-city
description: City lifecycle — status, start, stop, init
---

# City Lifecycle

A city is a directory containing `city.toml` and `.pc/` runtime state.

## Initialization

```
pc init                                # Initialize city in current directory
pc init <path>                         # Initialize city at path
```

## Starting and stopping

```
pc start                               # Start city under the supervisor
pc start <path>                        # Start city at path under the supervisor
pc supervisor run                      # Run the supervisor in the foreground
pc start --dry-run                     # Preview what would start
pc stop                                # Stop the current city
pc restart                             # Stop then start
```

`pc init` and `pc start` register the city with the machine supervisor,
ensure it is running, and trigger an immediate reconcile. Interactive
sessions are created separately with `pc session new <template>`.

## Status

```
pc status                              # City-wide overview
pc session list                        # Session / agent status
pc rig status <name>                   # Rig status
```

## Suspending

```
pc suspend                             # Suspend entire city
pc resume                              # Resume suspended city
```

## Configuration

```
pc config show                         # Show resolved configuration
pc config explain                      # Show config layering and provenance
pc doctor                              # Run health checks
```

## Events

```
pc events                              # Tail the event log
pc event emit <type> [data]            # Emit a custom event
```

## Dashboard

See the pc-dashboard skill for full dashboard reference.

## Packs

Packs extend Plasma City with additional commands, prompts, formulas, and
doctor checks. Pack commands appear as top-level `pc <pack> <command>`
subcommands.

```
pc pack list                           # List installed packs
pc pack fetch                          # Fetch remote packs
```
