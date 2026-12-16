<h1 align="center">Plasma City</h1>

<p align="center">
  <strong>Composable orchestration infrastructure for multi-agent coding workflows.</strong>
</p>

<p align="center">
  <a href="https://github.com/honki12345/plasma-city/actions/workflows/ci.yml?query=branch%3Amain"><img src="https://img.shields.io/github/actions/workflow/status/honki12345/plasma-city/ci.yml?branch=main&label=Build&style=for-the-badge" alt="Build status"></a>
  <a href="docs/"><img src="https://img.shields.io/badge/Docs-latest-c9a84c.svg?style=for-the-badge" alt="Documentation"></a>
  <a href="https://github.com/honki12345/plasma-city/releases"><img src="https://img.shields.io/github/v/release/honki12345/plasma-city?include_prereleases&style=for-the-badge" alt="GitHub release"></a>
  <a href="https://discord.gg/xHpUGUzZp2"><img src="https://img.shields.io/discord/1462817445562814505?label=Discord&logo=discord&logoColor=white&color=5865F2&style=for-the-badge" alt="Discord"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg?style=for-the-badge" alt="MIT License"></a>
</p>

Plasma City is an orchestration-builder SDK for multi-agent systems. It extracts
the reusable infrastructure from Gas Town into a configurable toolkit with
runtime providers, work routing, formulas, orders, health patrol, and a
declarative city configuration.

## Sponsors

<p align="center">
  <a href="https://blacksmith.sh/">
    <img src="docs/images/blacksmith-powered.png" alt="Powered by Blacksmith" height="40">
  </a>
</p>

## Coming from Gas Town?

Start with [Coming from Gas Town?](docs/getting-started/coming-from-gastown.md).
It maps Town roles, commands, plugins, convoys, and directory habits onto Gas
City's primitive-first model so experienced Gas Town users can ramp without
trying to port the entire Town architecture literally.

## What You Get

- Declarative city configuration in `city.toml`
- Multiple runtime providers: Rex (default), herdr, subprocess, and ACP
- Beads-backed work tracking, formulas, molecules, waits, and mail
- A controller/supervisor loop that reconciles desired state to running state
- Packs, overrides, and rig-scoped orchestration for multi-project setups

## Quickstart

See the full install guide at [docs/getting-started/installation.md](docs/getting-started/installation.md).

### Prerequisites

Plasma City requires the following tools on your system. `pc init` and
`pc start` check for these automatically and report any that are missing.

| Dependency | Required | Min Version | Install (macOS) | Install (Linux) |
|------------|----------|-------------|-----------------|-----------------|
| Rex | Always (default terminal runtime) | — | Rex app (`/Applications/Rex.app`) | Rex Server ([install](https://www.superlogical.com/rex/docs/linux/installation)) |
| git | Always | — | `brew install git` | `apt install git` |
| jq | Always | — | `brew install jq` | `apt install jq` |
| pgrep | Always | — | (included in macOS) | `apt install procps` |
| lsof | Always | — | (included in macOS) | `apt install lsof` |
| dolt | Beads provider `bd` | 2.1.0 or newer; 2.6.0 or newer with bd 1.4 | `brew install dolt` | [releases](https://github.com/dolthub/dolt/releases) |
| bd | Beads provider `bd` | 1.3.0 minimum, below 1.5.0 | [releases](https://github.com/gastownhall/beads/releases) | [releases](https://github.com/gastownhall/beads/releases) |
| flock | Beads provider `bd` | — | `brew install flock` | `apt install util-linux` |
| gh | Optional GitHub gates | — | `brew install gh` | [cli.github.com](https://cli.github.com/) |
| claude / codex / gemini | Per provider | — | See provider docs | See provider docs |

[Rex](https://www.superlogical.com/rex) is the default session backend **and**
the fallback, so it stays required even if you run agents on another backend.
You do not need a `[session] provider` line for it. Keep the Rex app (or Rex
Server) running yourself — Plasma City never starts or stops it. See
[Rex Session Provider](docs/reference/rex-provider.md).
[herdr](https://herdr.dev) is an optional alternative backend — see
[herdr Session Provider](docs/reference/herdr-provider.md) to enable it
per-agent, per-rig, or city-wide.

The `bd` (beads) provider is the default. To use a file-based store instead
(no dolt/bd/flock needed), set `PC_BEADS=file` or add `[beads] provider = "file"`
to your `city.toml`.

Managed Dolt checks require a final Dolt 2.1.0 or newer. Older and
pre-release builds are below Plasma City's managed bd/Dolt compatibility floor;
releases before 1.86.2 can also miss the upstream GC/writer deadlock fix in
dolthub/dolt commit `ccf7bde206`, which can hang `dolt_backup sync` under
heavy write load.

Install from Homebrew:

```bash
brew install plasmacity
pc version
```

Or build from source (requires `make`, Go 1.26.4+, and ICU for a transitive Dolt
CGO dependency — `brew install icu4c` on macOS, `apt install libicu-dev` on
Linux; on macOS the Makefile auto-detects the keg-only `icu4c` paths):

```bash
make install

pc init ~/bright-lights
cd ~/bright-lights
pc start

mkdir hello-world
cd hello-world
git init
pc rig add .

bd create "Create a script that prints hello world"
pc session attach mayor
```

### Nix/Flox machines (ICU not on the default CGO path)

On NixOS / Flox-managed Linux toolchains, system include/lib dirs are not
searched, so the build fails with `fatal error: unicode/uregex.h: No such file
or directory`. Point CGO at the Nix-store ICU dev headers + matching runtime
lib (pick the dev output whose propagated lib matches your `pc`/`dolt` link, to
avoid ICU version skew), and disable the Makefile's `/usr/lib` fallback so the
Nix and system toolchains don't get mixed:

```bash
# Re-resolve the dev header path if the store path changes:
#   find /nix/store -maxdepth 3 -path '*icu4c*-dev/include/unicode/uregex.h'
# Match the lib to what your installed binary links: ldd $(which pc) | grep icu
ICU_DEV=/nix/store/dvhx24q4icrig4q1v1lp7kzi3izd5jmb-icu4c-76.1-dev
ICU_LIB=/nix/store/i4lj3w4yd9x9jbi7a1xhjqsr7bg8jq7p-icu4c-76.1

CGO_ENABLED=1 \
CGO_CPPFLAGS="-I$ICU_DEV/include" \
CGO_LDFLAGS="-L$ICU_LIB/lib" \
SYS_USR_CGO_FALLBACK=0 \
  make build      # or: go build -o bin/pc ./cmd/pc
```

CGO-backed tests (e.g. `go test ./internal/beads`) take the same three CGO_*
vars — no `CGO_ENABLED=0` workaround needed once ICU is pointed at correctly.

For the longer walkthrough, start with
[Tutorial 01](docs/tutorials/01-cities-and-rigs.md).

## Documentation

📖 **Read the docs: [docs/](docs/)** (Mintlify sources; there is no separate hosted site)

The docs now use a Mintlify structure rooted in [`docs/`](docs/README.md).

- [Docs Home](docs/index.mdx)
- [Installation](docs/getting-started/installation.md)
- [Quickstart](docs/getting-started/quickstart.md)
- [How Plasma City Works](docs/getting-started/how-gas-city-works.md)
- [Contributors](engdocs/contributors/index.md)
- [Reference](docs/reference/index.md)
- [Architecture](engdocs/architecture/index.md)
- [Design Docs](engdocs/design/index.md)
- [Archive](engdocs/archive/index.md)

Preview the docs locally:

```bash
make docs-dev

# or directly from the repo root
./mint.sh dev
```

## Repository Map

| Path | What it contains |
|---|---|
| `cmd/pc/` | CLI entrypoints, controller wiring, runtime assembly, and command handlers |
| `internal/runtime/` | Runtime provider abstraction plus Rex (default), herdr, subprocess, ACP, and t3bridge implementations |
| `internal/config/` | `city.toml` schema, validation, composition, packs, patches, and override resolution |
| `internal/beads/` | Store abstraction and provider implementations for beads (work, mail, convoys) and waits |
| `internal/session/` | Session bead metadata, wait lifecycle helpers, and session identity utilities |
| `internal/orders/` | Order parsing and scanning for periodic dispatch |
| `internal/convergence/` | Bounded iterative refinement loops and gate handling |
| `internal/api/` | HTTP API handlers and resource views |
| `docs/` | Mintlify docs site (tutorials, guides, reference) |
| `engdocs/` | Contributor-facing architecture, design docs, proposals, and archive |
| `examples/` | Example cities, packs, formulas, and reference topologies |
| `contrib/` | Helper scripts, Dockerfiles, and integration support assets |
| `test/` | Integration and support test packages |

### Where to start

- **CLI behavior** — `cmd/pc/`, then the command-specific helper it calls.
- **Runtime/provider work** — `internal/runtime/runtime.go` and the provider package you're changing.
- **Config and pack behavior** — `internal/config/config.go`, `compose.go`, and `pack.go`.
- **Work dispatch (sling)** — `cmd/pc/cmd_sling.go` and `internal/beads/`.
- **Supervisor, sessions, wake/sleep** — `cmd/pc/`, `internal/session/`, and `internal/runtime/`.

For the concepts these packages implement, see
[How Plasma City Works](docs/getting-started/how-gas-city-works.md). For a deeper
package walkthrough, see
[`engdocs/contributors/codebase-map.md`](engdocs/contributors/codebase-map.md).

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) and
[engdocs/contributors/index.md](engdocs/contributors/index.md) before opening a
PR.

Useful commands:

- `make setup`
- `make check`
- `make check-docs`
- `make test-integration`

## License

MIT
