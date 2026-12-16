# Devcontainer for plasmacity

This devcontainer reproduces a development environment for [honki12345/plasma-city](https://github.com/honki12345/plasma-city) per the [official installation guide](https://github.com/honki12345/plasma-city/blob/main/docs/getting-started/installation.md).

## What it installs

| Tool | Source | Version |
|---|---|---|
| Go 1.26 | `mcr.microsoft.com/devcontainers/go` base image | 1.26 (matches `go.mod`) |
| `tmux` | apt | system (legacy: Plasma City no longer uses tmux since 2026-12; `devcontainer.json` still installs it until that file is updated) |
| `jq` | apt | system |
| `libicu-dev` | apt | system |
| `flock` | apt | system (via `util-linux`) |
| `git` | devcontainer feature | latest |
| `gh` | devcontainer feature | latest |
| `dolt` | `.github/scripts/install-dolt-archive.sh` (SHA-256 verified) | `DOLT_VERSION` from `deps.env` (currently 2.6.0) |
| `bd` (Beads CLI) | `.github/scripts/install-bd-archive.sh` (SHA-256 verified) | `BD_VERSION` from `deps.env` (currently v1.3.2) |
| `pc` (Plasma City) | `make install` from source | built from current commit |

Versions come from `deps.env` so bumping is one file change.

## Lifecycle

| Hook | Runs | Notes |
|---|---|---|
| `onCreateCommand` | Once on container create | `apt install` of the system packages |
| `postCreateCommand` | Once after `onCreate` | Installs `dolt` and `bd` via the canonical `.github/scripts/install-*-archive.sh` scripts (pinned, SHA-256 verified), then builds and installs `pc` from source |
| `postStartCommand` | Every time the container starts | Smoke check that all binaries are on PATH |

## Why source build, not Homebrew

The [installation guide](https://github.com/honki12345/plasma-city/blob/main/docs/getting-started/installation.md) recommends Homebrew for daily use. The devcontainer uses the source-build path because:

1. The devcontainer is for contributors and reviewers — `make install` from source is the path documented in "Build from source" and "Contributor setup"
2. Homebrew is not available in the base `devcontainers/go` Ubuntu image
3. Source build matches what CI does in `.github/actions/setup-plasmacity-ubuntu/`

## Dolt data persistence

`mounts` declares a named volume `pc-cities` at `/home/vscode/pc-cities`. Plasma City stores managed Dolt data under each city's `.beads/dolt`, so **initializing cities under `~/pc-cities/` is what makes them survive container rebuilds.** A city created at `~/pc-cities/my-city` writes its Dolt databases to `~/pc-cities/my-city/.beads/dolt`, which lives inside the persisted volume. Cities initialized elsewhere are not persisted.

## What this does NOT install

- `claude` (Claude Code CLI) — not required for plasmacity itself, only for agent runtime providers. Install manually if you `pc sling claude`.
- Other agent CLIs (codex, gemini, etc.) — same as above.
- Homebrew — not present in Linux devcontainer base image.

## Testing the devcontainer

```bash
# From repo root, with the devcontainer CLI installed:
devcontainer up --workspace-folder .
devcontainer exec --workspace-folder . bash -c \
  'pc version && pc init ~/pc-cities/test-city && cd ~/pc-cities/test-city && mkdir -p /tmp/test-rig && git -C /tmp/test-rig init && pc rig add /tmp/test-rig'
```

Or in VS Code: `Ctrl+Shift+P` → "Dev Containers: Reopen in Container".

## After `pc init`

Follow the [Quickstart](https://github.com/honki12345/plasma-city/blob/main/docs/getting-started/quickstart.md):

```bash
pc init ~/pc-cities/my-city
cd ~/pc-cities/my-city
mkdir ~/hello-world && cd ~/hello-world && git init && cd -
pc rig add ~/hello-world
cd ~/hello-world
pc sling claude "Create a script that prints hello world"
bd show <bead-id> --watch
```

Initialize cities under `~/pc-cities/` so their managed Dolt data persists across rebuilds (see [Dolt data persistence](#dolt-data-persistence)).

## Note on `pc` and Oh My Zsh

If your shell aliases `pc` to `git commit --verbose`, use `command pc ...` to bypass it. The base image here uses bash by default so this is not a problem, but if you opt into Oh My Zsh you'll need the workaround from the [troubleshooting guide](https://github.com/honki12345/plasma-city/blob/main/docs/getting-started/troubleshooting.md#oh-my-zsh-git-plugin-hides-pc).
