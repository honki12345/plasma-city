---
title: "Find and Import Public Packs"
description: Find and import first-party packs from the public Plasma City registry.
---

Plasma City publishes first-party reusable packs through the public
`gascity-packs` registry — a discovery catalog for finding packs to import (the
model lives in
[Understanding Packs](/guides/understanding-packs#registries-handles-and-sources)).
The public `main` registry is configured by default, so there is nothing to
add. Refresh its catalog before browsing:

```bash
pc pack registry refresh main
```

Search and inspect entries:

```bash
pc pack registry search plasmacity
pc pack registry show main:plasmacity
```

When you decide to use a pack, prefer the import command printed by
`pc pack registry show`. It writes the durable `source` URL and selected
`version`; it does not write the local registry handle into `pack.toml`.

## First-Party Packs

| Pack | Use it for | Registry source |
|---|---|---|
| `plasmacity` | Plasma City planning and implementation workflow support. | `https://github.com/gastownhall/gascity-packs/tree/main/plasmacity` |
| `gastown` | Default Gas Town coding workflow support. | `https://github.com/gastownhall/gascity-packs/tree/main/gastown` |
| `cass` | Coding Agent Session Search prompt fragments and skill overlays. | `https://github.com/gastownhall/gascity-packs/tree/main/cass` |
| `discord` | Discord services, commands, and prompt fragments. | `https://github.com/gastownhall/gascity-packs/tree/main/discord` |
| `github` | GitHub webhook intake services and commands. | `https://github.com/gastownhall/gascity-packs/tree/main/github` |
| `slack-full` | Slack services, commands, and adapter integration. | `https://github.com/gastownhall/gascity-packs/tree/main/slack-full` |
| `slack-channel` | Shared Slack channel routing and session identity. | `https://github.com/gastownhall/gascity-packs/tree/main/slack-channel` |
| `slack-mini` | Minimal Slack mention bridge and outbound messaging. | `https://github.com/gastownhall/gascity-packs/tree/main/slack-mini` |

## Built-In Packs

Built-in packs (`core`, `bd`) are explicit pinned imports `pc init` writes, not
registry entries — see [System Packs](/reference/system-packs) for that
contract.

## Freshness

Registry records are cached locally, and `pc pack registry search`/`show` warn
when the cache is older than the freshness window (default 24 hours). Pass
`--refresh` to fetch the latest catalog first, or set `PC_REGISTRY_FRESHNESS` to
a Go duration to change the window:

```bash
pc pack registry search plasmacity --refresh
PC_REGISTRY_FRESHNESS=1h pc pack registry search plasmacity
```

## Publishing

```bash
pc pack registry publish .
```

`pc pack registry publish <path>` submits a pack to the configured registry
service. The hosted registry reviews and lands the change before others see it;
refresh local caches afterward.

## Publish Request Updates

After a successful publish, follow the printed request command to check its
status and any Registry feedback:

```bash
pc pack registry requests prq_example
```

List your recent requests with `pc pack registry requests`. This read-only
status report uses your personal Registry login; run `pc pack registry login`
if you have not logged in yet. A withdrawn request tells you to address the
decision and submit a new request.
