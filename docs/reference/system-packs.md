---
title: Builtin Packs
description: Built-in packs bundled with pc and composed via pinned imports.
---

# Builtin Packs

Plasma City ships with a small set of built-in packs. These packs are embedded
in the `pc` binary and served from the user-global pack cache under
`$PC_HOME/cache/repos/` (default `~/.pc/cache/repos/`). Nothing is
materialized into the city; the binary pre-seeds the cache with its own
embedded content at each pack's canonical pinned commit, so the pinned
imports below resolve offline.

Built-in packs are not implicit: nothing splices them into config composition
at load time. They compose only through explicit pinned imports in
`pack.toml`, which `pc init` writes for you:

```toml
[imports.core]
source = "https://github.com/honki12345/plasma-city.git//internal/bootstrap/packs/core"
version = "sha:<pinned commit>"

[imports.bd]
source = "https://github.com/honki12345/plasma-city.git//examples/bd"
version = "sha:<pinned commit>"
```

`pc init` also writes a matching `packs.lock`. The canonical pin is served
offline from the binary's embedded copy; pinning a bundled source at any
other commit makes it an ordinary remote import; `pc import install`
fetches that exact commit from git, so editing the pin always does what it
says. One exception: when a pc release moves the canonical `core`/`bd`/`dolt`
pin, the pins earlier releases wrote keep being served from the embedded
copy (they always meant "the built-in pack", not that commit's tree), so an
upgraded city keeps loading offline, and `pc doctor` lists them as a
warning. `pc doctor --fix` rewrites them to the current pin. Restart the
supervisor on the new binary (`pc supervisor stop`, then
`pc supervisor start`) before running `pc doctor --fix`: an older pc still
running does not know the new pin and fails with "locked but not cached"
until `pc import install` fetches it.

The `bd` entry is written only for cities using the `bd` beads provider (the
default); cities on other providers get only `core`. The `bd` pack pulls in
the `dolt` pack transitively via its own `[imports.dolt]`, so dolt never
needs its own import. The `gastown` and `plasmacity` packs are also bundled but
never required -- they arrive via the templates that use them (`pc init`
gastown/plasmacity options) or an explicit import.

The plasmacity template also writes a default rig import of the plasmacity pack's
role agents (`pc-roles`, source `.../gascity-packs/tree/main/plasmacity/roles`),
pinned to the same commit as `[imports.gc]`. That subpack ships inside the
bundled plasmacity pack, so at that pin it resolves offline from the same
embedded copy; `pc init` and `pc rig add` never clone gascity-packs for it.
`pc doctor --fix` re-pins it together with `[imports.gc]` when a newer `pc`
moves the plasmacity pin.

## Core Pack

The bundled `core` pack contributes the baseline behavior that helps agents
operate in a Plasma City workspace:

| Area | What `core` contributes |
|---|---|
| **Skills** | `gc-*` skills that teach agents how to use Plasma City workflows and commands. |
| **Prompts** | Default worker prompt assets. |
| **Formulas** | Core formulas such as `mol-do-work`, `mol-scoped-work`, and related workflow formulas. |
| **Orders** | Mechanical housekeeping orders folded in from the former `maintenance` pack, plus built-in orders such as `beads-health`. |
| **Doctor checks** | The `check-binaries` check (reported by `pc doctor` as `core:check-binaries`), which verifies the binaries the housekeeping orders need. |
| **Provider overlays** | Per-provider hook and instruction overlays for supported coding agents. |

The `core` pack deliberately ships no agents. Packs that need long-lived
utility workers define their own -- for example, the `gastown` pack owns the
`dog` utility pool and the `mol-shutdown-dance` formula, and the `dolt` pack
ships its own separate `dog` agent for Dolt maintenance formulas.

## Doctor Repair And Migration

`pc doctor` includes a fixable check named `builtin-pack-imports`. It flags
required built-in imports missing from the composed config and legacy
`workspace.includes` entries that point at the retired per-city
`.pc/system/packs` tree, and `pc doctor --fix` migrates the city: it strips
the legacy includes from `city.toml`, adds the missing pinned imports to
`pack.toml` (creating a minimal one for legacy cities), and refreshes
`packs.lock` plus the cache.

Config load re-seeds the user-global cache for canonically pinned bundled
sources, prunes any leftover `.pc/system/packs` tree, and emits a
once-per-city warning when a required built-in import is missing from the
composed config. Bundled sources pinned at non-canonical commits are left
to `pc import install` like any other remote import.

## Inspect The Files

To inspect the exact core-pack files your city composes, resolve the import
and look inside the cache:

```shell
$ pc import check
$ find "$(pc config show --json | jq -r '.pack_dirs[] | select(test("packs/core"))')" -maxdepth 2 -type f | sort
```

The cached files are implementation assets owned by `pc`. They are useful
for learning and debugging, but local edits are not a stable customization
surface (the binary restores its embedded content). Put custom behavior in
your own city files or packs instead.

## Related Commands

Some commands show the artifacts after the builtin packs are loaded:

| Command | What it reveals |
|---|---|
| `pc skill list` | Skills contributed by loaded packs, including `core.gc-*` skills. |
| `pc formula list` | Available formulas, including formulas from builtin packs. See the [Formula Specification](/reference/specs/formula-spec-v2#11-file-naming-and-layers). |
| `pc order list` | Available orders, including orders from builtin packs. See [Tutorial 07 - Orders](/tutorials/07-orders). |

`pc pack registry ...` commands discover public registry entries. They do not
make the built-in `core` pack a registry dependency.
