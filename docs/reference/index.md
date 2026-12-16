---
title: Overview
description: Every Plasma City reference page — generated docs, hand-maintained references, specifications, and internals.
---

Reference material answers "what exactly is this?" — commands, config keys,
APIs, formats, and contracts, stated precisely. Tutorials and guides teach;
these pages are for looking things up.

## Generated Docs

Regenerated from code by `go run ./cmd/genschema` and `go run ./cmd/genspec`
(the pre-commit hook keeps them in sync) — edit the Go sources, never these
pages.

| Page | Covers |
|---|---|
| [CLI Reference](/reference/cli) | Every `pc` command, flag, and example |
| [Plasma City Configuration](/reference/config) | The `city.toml` schema |
| [Supervisor REST API](/reference/api) | The typed HTTP + SSE control plane |
| [pc events Output Formats](/reference/events) | Exact output formats emitted by `pc events` |
| [Schemas](/reference/schema) | Downloadable machine-readable schema artifacts (OpenAPI, events, city/pack schemas) |

## Hand-Maintained References

| Page | Covers |
|---|---|
| [Gas Town → Plasma City Command Map](/reference/gastown-command-map) | The closest `pc`/`bd` equivalent for each `gt` command |
| [System Packs](/reference/system-packs) | Built-in packs bundled with `pc` |
| [Command Execution Trust Boundaries](/reference/trust-boundaries) | Which component runs what, and with whose authority |
| [Rex Session Provider](/reference/rex-provider) | The default terminal runtime: install, configuration, remote Rex servers |
| [Exec Beads Provider](/reference/exec-beads-provider) | The `exec` beads backend contract |
| [herdr Session Provider](/reference/herdr-provider) | The opt-in herdr terminal runtime |

## Sibling Sections

- **[Specifications](/reference/specs/index)** — authoritative, normative
  specs for file formats and contracts (packs, formulas v1, formulas v2).
- **[Internal](/reference/internal/index)** — internals-grade reference for
  operators and contributors.
