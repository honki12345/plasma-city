---
title: "CLI Reference"
description: "Every pc command, flag, and example, generated from the CLI definitions."
---

> **Auto-generated** — do not edit. Run `go run ./cmd/genschema` to regenerate.

## Global Flags

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--city` | string |  | path to the city directory (default: walk up from cwd) |
| `--city-name` | string |  | remote city name for --city-url (does not overload --city) |
| `--city-url` | string |  | operate a REMOTE city at this base URL (https; requires --city-name) |
| `--context` | string |  | operate the REMOTE city named by this context (~/.pc/contexts.toml) |
| `--json-schema` | string |  | emit JSON Schema for this command; optional value: result or failure |
| `--rig` | string |  | rig name or path (default: discover from cwd) |

## pc

Plasma City CLI — orchestration-builder for multi-agent workflows

```
pc [flags]
```

| Subcommand | Description |
|------------|-------------|
| [pc agent](#pc-agent) | Manage agent configuration |
| [pc agent-script](#pc-agent-script) | Run a deterministic YAML agent script |
| [pc analyze](#pc-analyze) | Read-only analysis over events and beads |
| [pc bd](#pc-bd) | Run bd in the correct rig directory |
| [pc beads](#pc-beads) | Manage the beads provider |
| [pc build-image](#pc-build-image) | Build a prebaked agent container image |
| [pc cities](#pc-cities) | List registered cities |
| [pc completion](#pc-completion) | Generate the autocompletion script for the specified shell |
| [pc config](#pc-config) | Inspect and validate city configuration |
| [pc context](#pc-context) | Manage named remote cities (~/.pc/contexts.toml) |
| [pc converge](#pc-converge) | Manage convergence loops (bounded iterative refinement) |
| [pc convoy](#pc-convoy) | Manage convoys — graphs of related work |
| [pc costs](#pc-costs) | Show per-run usage and estimated cost for this city |
| [pc dashboard](#pc-dashboard) | Open the web dashboard in your browser |
| [pc doctor](#pc-doctor) | Check workspace health |
| [pc dolt-cleanup](#pc-dolt-cleanup) | Find and remove orphaned Dolt databases (Go-side core) |
| [pc event](#pc-event) | Event operations |
| [pc events](#pc-events) | Show events from the PC API |
| [pc extmsg](#pc-extmsg) | Manage external-conversation bindings |
| [pc formula](#pc-formula) | Manage and inspect formulas |
| [pc github](#pc-github) | GitHub integration commands |
| [pc graph](#pc-graph) | Show dependency graph for beads |
| [pc handoff](#pc-handoff) | Send handoff mail and restart controller-managed sessions |
| [pc help](#pc-help) | Help about any command |
| [pc hook](#pc-hook) | Find routed work for an agent |
| [pc import](#pc-import) | Manage pack imports |
| [pc init](#pc-init) | Initialize a new city |
| [pc lint](#pc-lint) | Validate a pack before merge |
| [pc login](#pc-login) | Log in to a hosted Plasma City service |
| [pc logout](#pc-logout) | Log out of a hosted Plasma City service (revoke the session and forget the token) |
| [pc mail](#pc-mail) | Send and receive messages between agents and humans |
| [pc maintenance](#pc-maintenance) | Dolt store maintenance (pc + snapshot) |
| [pc mcp](#pc-mcp) | Inspect projected MCP config |
| [pc metrics](#pc-metrics) | Inspect or control Plasma City command usage metrics |
| [pc nudge](#pc-nudge) | Inspect and deliver deferred nudges |
| [pc order](#pc-order) | Manage orders (scheduled and event-driven dispatch) |
| [pc pack](#pc-pack) | Manage remote pack sources |
| [pc prime](#pc-prime) | Output the behavioral prompt for an agent |
| [pc prompt](#pc-prompt) | Author and inspect agent prompt templates |
| [pc ready](#pc-ready) | List ready (claimable) work across every store in the city |
| [pc register](#pc-register) | Register a city with the machine-wide supervisor |
| [pc reload](#pc-reload) | Reload the current city's config without restarting the city/controller |
| [pc restart](#pc-restart) | Restart all agent sessions in the city |
| [pc resume](#pc-resume) | Resume a suspended city |
| [pc rig](#pc-rig) | Manage rigs (projects) |
| [pc runtime](#pc-runtime) | Process-intrinsic runtime operations |
| [pc service](#pc-service) | Inspect workspace services |
| [pc session](#pc-session) | Manage interactive chat sessions |
| [pc shell](#pc-shell) | Manage the Plasma City shell integration hook |
| [pc skill](#pc-skill) | List visible skills |
| [pc sling](#pc-sling) | Route work to a session config or agent |
| [pc start](#pc-start) | Start the city under the machine-wide supervisor |
| [pc status](#pc-status) | Show city-wide status overview |
| [pc stop](#pc-stop) | Stop all agent sessions in the city |
| [pc storage](#pc-storage) | Inspect and migrate this city's storage-class layout |
| [pc supervisor](#pc-supervisor) | Manage the machine-wide supervisor |
| [pc suspend](#pc-suspend) | Suspend the city (all agents effectively suspended) |
| [pc trace](#pc-trace) | Inspect and control session reconciler tracing |
| [pc unregister](#pc-unregister) | Remove a city from the machine-wide supervisor |
| [pc version](#pc-version) | Print pc version |
| [pc wait](#pc-wait) | Inspect and manage durable session waits |
| [pc whoami](#pc-whoami) | Show the authenticated hosted Plasma City account |
| [pc worktree](#pc-worktree) | Ensure or verify agent workspace worktrees |

## pc agent

Manage agent configuration in city.toml.

Runtime operations (attach, list, peek, nudge, kill, start, stop, destroy)
have moved to "pc session" and "pc runtime".

```
pc agent
```

| Subcommand | Description |
|------------|-------------|
| [pc agent add](#pc-agent-add) | Add an agent scaffold |
| [pc agent is-foreign](#pc-agent-is-foreign) | Report whether this city can vouch for a claim's assignee |
| [pc agent list](#pc-agent-list) | List configured agents |
| [pc agent resume](#pc-agent-resume) | Resume a suspended agent |
| [pc agent suspend](#pc-agent-suspend) | Suspend an agent (reconciler will skip it) |

## pc agent add

Add a new agent scaffold under agents/&lt;name&gt;/.

Creates agents/&lt;name&gt;/prompt.template.md and, when needed,
agents/&lt;name&gt;/agent.toml. These files live in the city directory and do
not append [[agent]] blocks to city.toml.

Use --prompt-template to copy prompt content from an existing file into
the canonical prompt.template.md location. Schema-2 convention agents are
city-scoped; define rig-scoped agents in pack config or [[patches.agent]].
Use --suspended to scaffold the agent in a suspended state.

```
pc agent add --name <name> [flags]
```

**Example:**

```
pc agent add --name mayor
pc agent add --name polecat
pc agent add --name worker --prompt-template ./worker.md --suspended
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--dir` | string |  | Legacy working directory for schema-1 agents; schema-2 convention agents are city-scoped |
| `--json` | bool |  | Output in JSONL format |
| `--name` | string |  | Name of the agent |
| `--prompt-template` | string |  | Path to prompt template file (relative to city root) |
| `--suspended` | bool |  | Register the agent in suspended state |

## pc agent is-foreign

Report whether this city can vouch for a claim's assignee identity.

An identity is local when it resolves against this city's roster (configured
agents, named sessions, pool and namepool instances), or when one of this
city's own session records, open or closed, answers to it under its bead ID,
session name, alias, configured named identity or sole alias-history entry.
Anything else is foreign: on a shared rig store, another city's claims look
exactly like this. Every identity shape is checked, qualified or bare.

Exit codes:
  0  local    this city can vouch for the identity
  1  foreign  this city cannot vouch for it; protect the claim
  2  unknown  this city cannot answer (no roster, a failed lookup, bad usage);
              protect the claim

"local" is not a liveness claim: a dead local claimant is still local, and the
caller has to establish liveness itself.

Callers that reap claims on this verdict must fail closed: treat a missing
verb, exit 2, or unparseable output as "protect", never as "local". Pass the
identity after "--" when it is untrusted text.

```
pc agent is-foreign <identity> [flags]
```

**Example:**

```
pc agent is-foreign repo/worker-3
pc agent is-foreign --json -- "$assignee"
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | Output in JSON format |

## pc agent list

List configured agents from the resolved city configuration.

Use --json to inspect agent routing fields, including effective work_query
and sling_query values.

```
pc agent list [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | Output in JSON format |

## pc agent resume

Resume a suspended agent by clearing suspended in its durable config.

The reconciler will start the agent on its next tick. Supports bare
names (resolved via rig context) and qualified names (e.g. "myrig/worker").

```
pc agent resume <name> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | Output in JSONL format |

## pc agent suspend

Suspend an agent by setting suspended=true in its durable config.

Suspended agents are skipped by the reconciler — their sessions are not
started or restarted. Existing sessions continue running but won't be
replaced if they exit. Use "pc agent resume" to restore.

```
pc agent suspend <name> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | Output in JSONL format |

## pc agent-script

Run a deterministic YAML agent script for examples and demos.

The runner probes pc hook once, selects the matching turn, and executes the
configured actions. It is intentionally small and generic: role behavior stays
in the YAML script.

Status: experimental. Plasma City owns this runner so repository examples can be
tested without external helper binaries; the YAML action surface may change
until a stable SDK boundary exists.

For k8s-backed agent-script agents, set lifecycle = "one_shot" in the agent
config so the runtime treats a clean script exit as expected work completion
instead of startup death.

```
pc agent-script --script <path> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--script` | string |  | agent script YAML file |

## pc analyze

Analyze produces correlated reports over the events log and
bead state. All subcommands are read-only and safe to run alongside a
live controller.

```
pc analyze
```

| Subcommand | Description |
|------------|-------------|
| [pc analyze reliability](#pc-analyze-reliability) | Correlate session-lifecycle events with model/version/rig |

## pc analyze reliability

Reliability reports per-(model, prompt_version, rig) counts of
the tracked session-lifecycle events:

  session.crashed
  session.quarantined (reserved; current production paths do not emit it)
  session.idle_killed
  session.draining

Worker.operation events from #1252 supply the (model, prompt_version,
agent_name) tuple per session. Lifecycle events get attributed via the
session id or producer aliases from worker.operation payloads. Sessions
with worker.operation events but no lifecycle events count toward the
per-group total — they're the denominator side of crash-rate
calculations. Model and prompt_version are best-effort dimensions; the
report warns when the source event stream is missing them.

Read-only: this command never writes events or beads.

```
pc analyze reliability [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--city` | string |  | city directory (default: discover from cwd) |
| `--events` | string |  | explicit events.jsonl path (overrides city discovery) |
| `--json` | bool |  | emit JSON instead of a table |
| `--model` | string |  | filter to a specific model |
| `--rig` | string |  | filter to a specific rig |
| `--since` | string | `7d` | start of the analysis window — duration (1h, 7d) or RFC3339 timestamp |
| `--until` | string |  | end of the analysis window — duration (0s = now, 30m = 30 minutes ago) or RFC3339 timestamp |

## pc bd

Run a bd command routed to the correct rig directory.

When beads belong to a rig (not the city root), bd must run from the
rig directory to find the correct .beads database. This command resolves
the rig automatically from the --rig flag or by detecting the bead prefix
in the arguments.

Use --rig &lt;name&gt; to pin a specific rig store, or --city &lt;path&gt; to pin the
city (HQ) store. An explicit --city is a true scope override: it forces the
city store and disables rig auto-detection (PC_RIG, cwd, bead prefix), so a
deliberate city-scoped query is never silently downgraded to a rig store.

On a city that serves a coordination class from its own [storage] binding,
a by-id read or write of a bead that binding owns is answered in process
from the binding, not by bd against a work store that does not hold it.
--rig is refused for those beads rather than ignored or honored: it names a
work scope, and a relocated class is not partitioned by rig, so there is
nothing to narrow within. Drop --rig for a class-owned id. Auto-detected
scope (PC_RIG, -C, cwd) is unaffected, and --city still selects which city's
binding answers.

"pc bd ready" is refused outright on such a city, whatever arguments it is
given, and so is "pc bd list --ready", which bd documents as the same
semantics: both compute a frontier over one ledger and take no selector that
could reach another, so the answer is the work-class subset of the city's
ready set with no way to tell. Use "pc ready", which federates every store
the city spreads work across. It is flag-compatible with the "bd ready"
invocation the generated work query builds, not with all of "bd ready" —
"pc ready --help" lists what it takes. A city that relocates no class is
unaffected.

All arguments after "pc bd" are forwarded to bd unchanged, with one
exception: a "list" that filters on the wisps (ephemeral) tier —
"--type=molecule", "--type=wisp", "--mol-type", "--wisp-type" — also gets
"--include-infra". bd skips that tier on any list without the flag, so those
filters would otherwise return [] and exit 0 on a ledger full of live
molecules. Every other list is forwarded as written. "heartbeat
&lt;issue-id&gt;" forwards to bd's native heartbeat, which refreshes the claim's
lease and fails loudly when the caller no longer owns it. "show &lt;id&gt;
--watch" (or "show --current --watch", or the "view" alias) on a scope that
uses bd's proxied-server transport (the default for a new city), where bd
refuses watch mode, is served by pc instead: it re-runs "bd show" every 2
seconds and redraws when the bead's status or update time changes, until
Ctrl+C. Like bd's own watch, it renders the plain form and ignores show's
display flags (--json, --short, --long, --refs, --children). pc adds one
subcommand of its own: "release-if-current &lt;issue-id&gt; &lt;assignee&gt;", which
conditionally resets an in-progress assignment only when the bead still has
that assignee.

pc bd forces BD_EXPORT_AUTO=false to prevent bd's git auto-export hook
from wedging the wrapper after printing command output. If you need
auto-export behavior, invoke bd directly.

```
pc bd [bd-args...]
```

**Example:**

```
pc bd --rig my-project list
pc bd --rig my-project create "New task"
pc bd show my-project-abc          # auto-detects rig from bead prefix
pc bd list --rig my-project -s open
pc bd --city /path/to/city list    # pins the city (HQ) store, no rig auto-detect
pc bd heartbeat my-project-abc     # refresh the claim lease you hold
pc bd release-if-current my-project-abc worker-1
```

## pc beads

Manage the beads provider (backing store for issue tracking).

Subcommands for topology operations, health checking, diagnostics, exact-store
metadata compare-and-set, and read-only list/show routed through the supervisor
API with transparent fallback to direct bd reads.

```
pc beads
```

| Subcommand | Description |
|------------|-------------|
| [pc beads city](#pc-beads-city) | Manage canonical city endpoint topology |
| [pc beads health](#pc-beads-health) | Check beads provider health |
| [pc beads list](#pc-beads-list) | List beads (API-routed with bd fallback) |
| [pc beads metadata-cas](#pc-beads-metadata-cas) | Atomically compare and set one metadata key in an exact local store |
| [pc beads show](#pc-beads-show) | Show a single bead (API-routed with bd fallback) |

## pc beads city

Manage the canonical city endpoint topology for bd-backed beads stores.

Use use-managed to make the city pc-managed again. Use use-external to pin the
city to an external Dolt endpoint and rewrite inherited rig mirrors. Use
migrate-proxied to move a legacy pc-managed city onto bd's proxied-server
topology.

use-managed and use-external manage pc-owned endpoint topology only. They refuse
a city whose store the beads provider owns — one journaled in
.pc/scope-ownership.json, one transferred by the ownership handoff, or one bd's
metadata binds to the proxied-server path — because that endpoint lives in bd's
own files and is bd's to change.

```
pc beads city
```

| Subcommand | Description |
|------------|-------------|
| [pc beads city migrate-proxied](#pc-beads-city-migrate-proxied) | Migrate a legacy pc-managed city to bd's proxied-server topology |
| [pc beads city use-external](#pc-beads-city-use-external) | Set the city endpoint to an external Dolt server |
| [pc beads city use-managed](#pc-beads-city-use-managed) | Set the city endpoint to pc-managed |

## pc beads city migrate-proxied

Migrate a legacy pc-managed city, and the rigs that share its Dolt data
directory, onto bd's proxied-server topology.

The city's pc-managed `dolt sql-server` must already be stopped: run pc stop
first. bd cannot see a server pc started (it looks only for its own pid file),
so migrating against a live one commits the mode flip and leaves the scope
unusable until the server dies.

Each scope is migrated with bd's own `bd migrate from-server-to-proxied-server`,
city first. The command is idempotent — an already-proxied scope reports
"already migrated" — so a partially failed run can simply be rerun. It also
retires pc's own runtime publication for the city it just handed over.

On bd v1.3.0 this is the only supported migration for a legacy pc-managed city.
Procedure, refusals and recovery: engdocs/runbooks/beads-migrate-proxied.md.

```
pc beads city migrate-proxied [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--dry-run` | bool |  | report the plan without migrating anything |
| `--json` | bool |  | emit the per-scope report as JSON |
| `--rig` | stringArray |  | migrate only this rig (repeatable; default is every rig in city.toml) |

## pc beads city use-external

Set the city endpoint to an external Dolt server

```
pc beads city use-external [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--adopt-unverified` | bool |  | record the endpoint without live validation |
| `--dry-run` | bool |  | show the canonical changes without writing files |
| `--host` | string |  | external Dolt host |
| `--port` | string |  | external Dolt port |
| `--user` | string |  | external Dolt user |

## pc beads city use-managed

Set the city endpoint to pc-managed

```
pc beads city use-managed [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--dry-run` | bool |  | show the canonical changes without writing files |

## pc beads health

Check beads provider health and attempt recovery on failure.

Delegates to the provider's lifecycle health operation. For exec
providers (including bd/dolt), the script handles multi-tier checking
and recovery internally. For the file provider, always succeeds (no-op).

Also used by the beads-health system order for periodic monitoring.

```
pc beads health [flags]
```

**Example:**

```
pc beads health
pc beads health --quiet
pc beads health --json
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSON result |
| `--quiet` | bool |  | silent on success, stderr on failure |

## pc beads list

List beads across all rigs, routed through the supervisor API when
the controller is alive and falling back to a direct multi-store read
otherwise.

Supports --label, --status, --all, and --format. --format=json emits
JSON (API-path JSON includes _cache_age_s; fallback-path JSON omits
it). The bare --json flag is reserved by the CLI's JSON-contract layer
and is not wired for this command; use --format=json.

```
pc beads list [flags]
```

**Example:**

```
pc beads list
pc beads list --label ready-to-build
pc beads list --status open --format=json
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--all` | bool |  | include closed beads (default: all nonclosed statuses) |
| `--format` | string | `text` | output format: text or json |
| `--label` | string |  | filter to beads carrying this label |
| `--status` | string |  | filter to beads in this status |

## pc beads metadata-cas

Atomically compare and set one metadata key in one exact local bead store.

The store must be selected explicitly with --store-ref=city:&lt;name&gt; or
--store-ref=rig:&lt;name&gt;. This command never scans other stores, follows a
cross-store fallback, or operates on a remote city. A conflict is an ordinary
zero-exit outcome; capability, transport, readback, and validation failures are
non-zero.

Legacy file-provider cities created before scope-local file stores may map city
and rig references to the same shared city file. That provider-layout alias is
preserved for compatibility; it is not a search or cross-store fallback.

Use --json for the canonical machine-output contract. --format=json remains
accepted for compatibility. Combining --json with an explicit --format=text is
a usage error.

```
pc beads metadata-cas <bead-id> [flags]
```

**Example:**

```
pc beads metadata-cas tr-123 \
  --store-ref=rig:tributary \
  --key=semantic_review_sha \
  --expected=old-sha \
  --next=new-sha \
  --json
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--expected` | string |  | expected current value (explicit empty is allowed) |
| `--format` | string | `text` | output format: text or json |
| `--json` | bool |  | emit the canonical JSON result |
| `--key` | string |  | metadata key to compare and set |
| `--next` | string |  | replacement value (explicit empty is allowed) |
| `--store-ref` | string |  | exact local store: city:&lt;name&gt; or rig:&lt;name&gt; |

## pc beads show

Show one bead by ID, routed through the supervisor API when the
controller is alive and falling back to a direct multi-store lookup
otherwise.

Supports --format. --format=json emits JSON (API-path JSON includes
_cache_age_s; fallback-path JSON omits it). The bare --json flag is
reserved by the CLI's JSON-contract layer and is not wired for this
command; use --format=json.

```
pc beads show <bead-id> [flags]
```

**Example:**

```
pc beads show ga-abc
pc beads show ga-abc --format=json
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--format` | string | `text` | output format: text or json |

## pc build-image

Assemble a Docker build context from city config, prompts, formulas,
and rig content, then build a container image with everything pre-staged.

Pods using the prebaked image skip init containers and file staging,
reducing startup from 30-60s to seconds. Configure with prebaked = true
in [session.k8s].

Secrets (Claude credentials) are never baked — they stay as K8s Secret
volume mounts at runtime.

```
pc build-image [city-path] [flags]
```

**Example:**

```
# Build context only (no docker build)
pc build-image ~/bright-lights --context-only

# Build and tag image
pc build-image ~/bright-lights --tag my-city:latest

# Build with rig content baked in
pc build-image ~/bright-lights --tag my-city:latest --rig-path demo:/path/to/demo

# Build and push to registry
pc build-image ~/bright-lights --tag registry.io/my-city:latest --push
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--base-image` | string | `pc-agent:latest` | base Docker image |
| `--context-only` | bool |  | write build context without running docker build |
| `--json` | bool |  | emit JSON summary |
| `--push` | bool |  | push image after building |
| `--rig-path` | stringSlice |  | rig name:path pairs (repeatable) |
| `--tag` | string |  | image tag (required unless --context-only) |

## pc cities

List all cities registered with the machine-wide supervisor.

```
pc cities [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | Output one JSONL result record |

| Subcommand | Description |
|------------|-------------|
| [pc cities list](#pc-cities-list) | List registered cities |

## pc cities list

List registered cities

```
pc cities list [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | Output one JSONL result record |

## pc completion

Generate the autocompletion script for pc for the specified shell.
See each sub-command's help for details on how to use the generated script.

```
pc completion
```

| Subcommand | Description |
|------------|-------------|
| [pc completion bash](#pc-completion-bash) | Generate the autocompletion script for bash |
| [pc completion fish](#pc-completion-fish) | Generate the autocompletion script for fish |
| [pc completion powershell](#pc-completion-powershell) | Generate the autocompletion script for powershell |
| [pc completion zsh](#pc-completion-zsh) | Generate the autocompletion script for zsh |

## pc completion bash

Generate the autocompletion script for the bash shell.

This script depends on the 'bash-completion' package.
If it is not installed already, you can install it via your OS's package manager.

To load completions in your current shell session:

	source &lt;(pc completion bash)

To load completions for every new session, execute once:

#### Linux:

	pc completion bash &gt; /etc/bash_completion.d/pc

#### macOS:

	pc completion bash &gt; $(brew --prefix)/etc/bash_completion.d/pc

You will need to start a new shell for this setup to take effect.

```
pc completion bash
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--no-descriptions` | bool |  | disable completion descriptions |

## pc completion fish

Generate the autocompletion script for the fish shell.

To load completions in your current shell session:

	pc completion fish | source

To load completions for every new session, execute once:

	pc completion fish &gt; ~/.config/fish/completions/pc.fish

You will need to start a new shell for this setup to take effect.

```
pc completion fish [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--no-descriptions` | bool |  | disable completion descriptions |

## pc completion powershell

Generate the autocompletion script for powershell.

To load completions in your current shell session:

	pc completion powershell | Out-String | Invoke-Expression

To load completions for every new session, add the output of the above command
to your powershell profile.

```
pc completion powershell [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--no-descriptions` | bool |  | disable completion descriptions |

## pc completion zsh

Generate the autocompletion script for the zsh shell.

If shell completion is not already enabled in your environment you will need
to enable it.  You can execute the following once:

	echo "autoload -U compinit; compinit" &gt;&gt; ~/.zshrc

To load completions in your current shell session:

	source &lt;(pc completion zsh)

To load completions for every new session, execute once:

#### Linux:

	pc completion zsh &gt; "$&#123;fpath[1]&#125;/_pc"

#### macOS:

	pc completion zsh &gt; $(brew --prefix)/share/zsh/site-functions/_pc

You will need to start a new shell for this setup to take effect.

```
pc completion zsh [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--no-descriptions` | bool |  | disable completion descriptions |

## pc config

Inspect, validate, and debug the resolved city configuration.

The config system supports multi-file composition with includes,
packs, patches, and overrides. Use "show" to dump the resolved
config and "explain" to see where each value originated.

```
pc config
```

| Subcommand | Description |
|------------|-------------|
| [pc config explain](#pc-config-explain) | Show resolved config with provenance annotations |
| [pc config show](#pc-config-show) | Dump the resolved city configuration as TOML |

## pc config explain

Show the resolved configuration with provenance.

For agents (default): displays every resolved field with an annotation
showing which config file provided the value. Use --rig and --agent to
filter.

For providers (--provider): displays the resolved ProviderSpec along
with per-field and per-map-key attribution — which chain layer
(builtin:X or providers.Y) contributed each value. Useful for
debugging base-chain inheritance.

Use --json to emit machine-readable output (providers only).

```
pc config explain [flags]
```

**Example:**

```
pc config explain
pc config explain --agent mayor
pc config explain --rig my-project
pc config explain --provider codex-max
pc config explain --provider codex-max --json
pc config explain -f overlay.toml --agent polecat
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--agent` | string |  | filter to a specific agent name |
| `-f`, `--file` | stringArray |  | additional config files to layer (can be repeated) |
| `--json` | bool |  | emit JSON (requires --provider) |
| `--provider` | string |  | explain a provider's resolved chain instead of agents |
| `--rig` | string |  | filter to agents in this rig |

## pc config show

Dump the fully resolved city configuration as TOML.

Loads city.toml with all includes, packs, patches, and overrides,
then outputs the merged result. Use --validate to check for errors
without printing. Use --provenance to see which file contributed each
config element. Use -f to layer additional config files.

```
pc config show [flags]
```

**Example:**

```
pc config show
pc config show --validate
pc config show --provenance
pc config show --json
pc config show -f overlay.toml
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `-f`, `--file` | stringArray |  | additional config files to layer (can be repeated) |
| `--json` | bool |  | emit JSON |
| `--provenance` | bool |  | show where each config element originated |
| `--validate` | bool |  | validate config and exit (0 = valid, 1 = errors) |

## pc context

Manage the client-side registry of named remote cities.

A context names a remote city the pc CLI can operate over the HTTP+SSE control
plane: its URL, the remote city name, and an optional credential command. Select
a context per-invocation with --context &lt;name&gt;, or set a sticky default with
'pc context use &lt;name&gt;' (a discoverable local city always wins over the default).

```
pc context
```

| Subcommand | Description |
|------------|-------------|
| [pc context add](#pc-context-add) | Add a named remote city |
| [pc context current](#pc-context-current) | Show which city the current flags/env/cwd would target |
| [pc context list](#pc-context-list) | List named remote cities |
| [pc context remove](#pc-context-remove) | Remove a named remote city |
| [pc context show](#pc-context-show) | Show a named remote city |
| [pc context use](#pc-context-use) | Set the sticky default context |

## pc context add

Add a named remote city to ~/.pc/contexts.toml.

--url is required and must be https for a non-loopback host. --city sets the
remote city name (defaults to &lt;name&gt;). At most one credential technique applies:
--grant-command mints an X-GC-City-Write grant for a direct hardened self-host;
--credential-command mints a transport bearer consumed by an edge/proxy.

```
pc context add <name> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--ca-file` | string |  | PEM CA bundle to verify the server certificate |
| `--city` | string |  | remote city name (default: &lt;name&gt;) |
| `--credential-audience` | string |  | credential provider audience (provider mode) |
| `--credential-command` | string |  | command that mints a transport bearer (edge/proxy fronted) |
| `--credential-org` | string |  | optional credential provider organization (provider mode) |
| `--credential-required-scopes` | string |  | JSON array of required credential scopes (provider mode) |
| `--grant-command` | string |  | command that mints an X-GC-City-Write grant (direct hardened self-host) |
| `--insecure-skip-verify` | bool |  | skip TLS verification (dev only) |
| `--timeout` | string |  | REST request timeout, e.g. 120s (never applied to SSE streams) |
| `--tls-server-name` | string |  | override the TLS SNI / certificate name |
| `--url` | string |  | remote city base URL (https required for non-loopback) |

## pc context current

Dry-run the target resolver and report the winning tier.

Applies the same precedence as every command — explicit flag &gt; explicit env &gt;
local city discovery &gt; sticky default — and prints the target it would use,
noting what was shadowed. Makes no network call.

```
pc context current
```

## pc context list

List named remote cities

```
pc context list [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit one JSONL record per context |

## pc context remove

Remove a named remote city

```
pc context remove <name>
```

## pc context show

Show a named remote city

```
pc context show <name> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit a JSONL record |

## pc context use

Set the sticky default remote city.

The default is used only when no local city is discoverable from the current
directory — a local city always wins (git-like). Clear it with 'pc context use'
with no arguments is not supported; remove the default by removing the context.

```
pc context use <name>
```

## pc converge

Convergence loops are bounded multi-step refinement cycles.

A root bead + formula + gate = repeat until the gate passes or max
iterations are reached. The controller processes wisp_closed events
and drives the loop automatically.

```
pc converge
```

| Subcommand | Description |
|------------|-------------|
| [pc converge approve](#pc-converge-approve) | Approve and close a convergence loop (manual gate) |
| [pc converge create](#pc-converge-create) | Create a convergence loop |
| [pc converge iterate](#pc-converge-iterate) | Force next iteration (manual gate) |
| [pc converge list](#pc-converge-list) | List convergence loops |
| [pc converge retry](#pc-converge-retry) | Retry a terminated convergence loop |
| [pc converge status](#pc-converge-status) | Show convergence loop status |
| [pc converge stop](#pc-converge-stop) | Stop a convergence loop |
| [pc converge test-gate](#pc-converge-test-gate) | Dry-run the gate condition (no state changes) |
| [pc converge test-trigger](#pc-converge-test-trigger) | Dry-run the trigger condition (no state changes) |

## pc converge approve

Approve and close a convergence loop (manual gate)

```
pc converge approve <bead-id> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | Output JSONL summary |

## pc converge create

Create a convergence loop

```
pc converge create [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--evaluate-prompt` | string |  | Custom evaluate prompt (overrides formula default) |
| `--formula` | string |  | Formula to use (required) |
| `--gate` | string | `manual` | Gate mode: manual, condition, hybrid |
| `--gate-condition` | string |  | Path to gate condition script |
| `--gate-timeout` | string | `5m0s` | Gate execution timeout |
| `--gate-timeout-action` | string | `iterate` | Action on gate timeout: iterate, retry, manual, terminate |
| `--json` | bool |  | Output JSONL summary |
| `--max-iterations` | int | `5` | Maximum iterations |
| `--target` | string |  | Target agent (required) |
| `--title` | string |  | Convergence loop title |
| `--trigger` | string |  | Iteration trigger mode: event (gate each iteration on --trigger-condition). Empty disables. |
| `--trigger-condition` | string |  | Path to trigger condition script (required when --trigger=event) |
| `--var` | stringArray |  | Template variable (key=value, repeatable) |

## pc converge iterate

Force next iteration (manual gate)

```
pc converge iterate <bead-id> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | Output JSONL summary |

## pc converge list

List convergence loops

```
pc converge list [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--all` | bool |  | Include closed/terminated loops |
| `--all-rigs` | bool |  | List loops from city/HQ and every bound rig |
| `--json` | bool |  | Output as JSON |
| `--state` | string |  | Filter by state (active, waiting_manual, terminated) |

## pc converge retry

Retry a terminated convergence loop

```
pc converge retry <bead-id> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | Output JSONL summary |
| `--max-iterations` | int |  | Override max iterations (default: inherit from source) |

## pc converge status

Show convergence loop status

```
pc converge status <bead-id> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | Output as JSON |

## pc converge stop

Stop a convergence loop

```
pc converge stop <bead-id> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | Output JSONL summary |

## pc converge test-gate

Dry-run the gate condition (no state changes)

```
pc converge test-gate <bead-id> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | Output JSONL summary |

## pc converge test-trigger

Dry-run the trigger condition (no state changes)

```
pc converge test-trigger <bead-id> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | Output JSONL summary |

## pc convoy

Manage convoys — graphs of related work beads.

A convoy is a named graph of beads with dependencies. Convoys
group related issues via tracks dependencies.

Convoys are distinct from workflows — the DAGs compiled from
v2 formulas and managed by the dispatch
subsystem. The convoy lifecycle subcommands (create, list, status,
target, add, close, check, stranded, land) do not operate on
workflow roots; the dispatch subcommands (control, delete,
delete-source, reopen-source) manage workflow trees and their
control beads.

```
pc convoy
```

| Subcommand | Description |
|------------|-------------|
| [pc convoy add](#pc-convoy-add) | Add an issue to a convoy |
| [pc convoy check](#pc-convoy-check) | Auto-close convoys where all issues are closed |
| [pc convoy close](#pc-convoy-close) | Close a convoy |
| [pc convoy control](#pc-convoy-control) | Execute control beads or run the control-dispatcher loop |
| [pc convoy create](#pc-convoy-create) | Create a convoy and optionally track issues |
| [pc convoy delete](#pc-convoy-delete) | Close or delete a convoy and all its beads |
| [pc convoy delete-source](#pc-convoy-delete-source) | Close workflows sourced from a bead |
| [pc convoy land](#pc-convoy-land) | Land an owned convoy (terminate + cleanup) |
| [pc convoy list](#pc-convoy-list) | List open convoys with progress |
| [pc convoy reopen-source](#pc-convoy-reopen-source) | Reopen a source bead after workflow cleanup |
| [pc convoy status](#pc-convoy-status) | Show detailed convoy status |
| [pc convoy stranded](#pc-convoy-stranded) | Find convoys with ready work but no workers |
| [pc convoy target](#pc-convoy-target) | Set the target branch on a convoy |

## pc convoy add

Link an existing issue bead to a convoy.

Adds a tracks dependency from the convoy to the issue, making it appear
in the convoy's progress tracking without changing the issue parent.

```
pc convoy add <convoy-id> <issue-id> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL result |

## pc convoy check

Scan open convoys and auto-close any where all child issues are resolved.

Evaluates each open convoy's children. If all children have status
"closed", the convoy is automatically closed and an event is recorded.

```
pc convoy check [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL result |

## pc convoy close

Close a convoy bead manually.

Marks the convoy as closed regardless of child issue status. Use
"pc convoy check" to auto-close convoys where all issues are resolved.

```
pc convoy close <id> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL result |

## pc convoy control

Process a single control bead, or run the control-dispatcher loop
with --serve to continuously process ready control beads.
Use --follow &lt;agent&gt; to filter the serve loop to a specific agent template.

```
pc convoy control [bead-id] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--follow` | string |  | Run serve loop filtered to a specific agent template |
| `--serve` | bool |  | Run the control-dispatcher loop (continuous) |

## pc convoy create

Create a convoy and optionally link existing issues to it.

Creates a convoy bead and tracks any provided issue IDs. Issues can
also be added later with "pc convoy add".

```
pc convoy create <name> [issue-ids...] [flags]
```

**Example:**

```
pc convoy create sprint-42
pc convoy create sprint-42 issue-1 issue-2 issue-3
pc convoy create deploy --owner mayor --notify mayor --merge mr
pc convoy create auth-rewrite --owned --target integration/auth-rewrite
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL result |
| `--merge` | string |  | merge strategy: direct, mr, local |
| `--notify` | string |  | notification target on completion |
| `--owned` | bool |  | mark convoy as owned (manual lifecycle, no auto-close) |
| `--owner` | string |  | convoy owner (who manages it) |
| `--target` | string |  | target branch inherited by child work beads |

## pc convoy delete

Close all open beads in a convoy, or delete them.

Searches all stores (city + rigs) for the convoy root and all beads
with matching pc.root_bead_id. Without --force, shows a preview.

By default, beads are closed with pc.outcome=skipped. Use --delete to
remove them from the store via bd delete --cascade --force.

```
pc convoy delete <convoy-id> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--delete` | bool |  | Delete beads from the store instead of closing |
| `-f`, `--force` | bool |  | Actually close/delete (without this, shows preview) |

## pc convoy delete-source

Find every live workflow root sourced from the given bead and close
its subtree. By default this is a preview. Use --apply to mutate.
Use --delete with --apply to also delete closed beads.

```
pc convoy delete-source <source-bead-id> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--apply` | bool |  | Actually close/delete matched workflows |
| `--delete` | bool |  | Also delete beads from the store after closing |
| `--rig` | string |  | Select the rig store for the source bead |
| `--store-ref` | string |  | Select the source bead store (city:&lt;name&gt; or rig:&lt;name&gt;) |

## pc convoy land

Land an owned convoy, verifying all children are closed.

Landing is the natural lifecycle termination for owned convoys created
via "pc sling --owned". It verifies all children are closed (or uses
--force), closes the convoy bead, and records a ConvoyClosed event.

```
pc convoy land <convoy-id> [flags]
```

**Example:**

```
pc convoy land gc-42
pc convoy land gc-42 --force
pc convoy land gc-42 --dry-run
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--dry-run` | bool |  | preview what would happen |
| `--force` | bool |  | land even with open children |
| `--json` | bool |  | emit JSONL result |

## pc convoy list

List all open convoys with completion progress.

Shows each convoy's ID, title, and the number of closed vs total
child issues.

```
pc convoy list [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL result |

## pc convoy reopen-source

Reopen a source bead after workflow cleanup

```
pc convoy reopen-source <source-bead-id> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--rig` | string |  | Select the rig store for the source bead |
| `--store-ref` | string |  | Select the source bead store (city:&lt;name&gt; or rig:&lt;name&gt;) |

## pc convoy status

Show detailed status of a convoy and all its child issues.

Displays the convoy's ID, title, status, completion progress, and a
table of all child issues with their status and assignee.

```
pc convoy status <id> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL result |

## pc convoy stranded

Find open issues in convoys that have no assignee.

Lists issues that are ready for work but not claimed by any agent.
Useful for identifying bottlenecks in convoy processing.

```
pc convoy stranded [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL result |

## pc convoy target

Set the target branch metadata on a convoy.

Child work beads can inherit this target branch when slung with
feature-branch formulas such as mol-polecat-work.

```
pc convoy target <convoy-id> <branch> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL result |

## pc costs

Aggregate recorded usage facts (model tokens and compute wall-seconds)
by run for local cost insight.

Reads .pc/usage.jsonl (the local usage sink) and groups facts by run id. This
reflects facts only under the default "local" usage provider; with an "exec:"
or "discard" provider the facts are forwarded out of process or dropped, so
pc costs shows nothing local.

Cost is a list-price estimate for decision support, not an authoritative
charge; invocations with no pricing are flagged "unpriced" and excluded from
the cost total.

```
pc costs
```

**Example:**

```
pc costs
```

## pc dashboard

Open the PC dashboard in your browser.

The dashboard SPA is embedded in the pc binary and served same-origin by the
supervisor; it is no longer a separate static server. This command resolves the
supervisor URL, opens it in your default browser, and prints it too (or tells
you how to start the supervisor). Use --no-open to print the URL without
launching a browser.

```
pc dashboard [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--api` | string |  | PC API server URL override (auto-discovered by default) |
| `--no-open` | bool |  | print the dashboard URL instead of opening a browser |

| Subcommand | Description |
|------------|-------------|
| [pc dashboard serve](#pc-dashboard-serve) | Print where the web dashboard is served |

## pc dashboard serve

Report the URL where the PC dashboard is served.

The dashboard SPA is embedded in the pc binary and served same-origin by the
supervisor; "pc dashboard serve" no longer starts a static server. It resolves
and prints the supervisor URL (or tells you how to start the supervisor).

```
pc dashboard serve [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--api` | string |  | PC API server URL override (auto-discovered by default) |
| `--no-open` | bool |  | print the dashboard URL instead of opening a browser |

## pc doctor

Run diagnostic health checks on the city workspace.

Checks city structure, config validity, binary dependencies (git,
bd, dolt), controller status, agent sessions, zombie/orphan sessions,
bead stores, Dolt server health, event log integrity, formula compiler
requirements (deprecated contract = "graph.v2" opt-ins, missing
[requires] formula_compiler = "&gt;=2.0.0" declarations, and requirements
the host's [daemon] formula_v2 setting cannot satisfy), v2 config
deprecations such as legacy [formulas].dir, and per-rig health. Use
--fix for the canonical remediation path, including any safe mechanical
legacy-to-current pack rewrites that are available on this branch.

--check runs only the checks you name, so a caller after one verdict does
not pay for the whole sweep. It is repeatable and also accepts a comma
list, results keep their normal run order rather than the order you asked
for, and the exit code reflects the selected checks alone. A name that no
registered check matches fails the run: an empty result set would read as
a clean bill of health to a caller filtering by name. Which names exist
depends on the workspace, because doctor registers checks conditionally —
run without --check to see them, or name a nonexistent check to have them
listed.

```
pc doctor [flags]
```

**Example:**

```
pc doctor
pc doctor --fix
pc doctor --verbose
pc doctor --json
pc doctor --check controller
pc doctor --check controller --check events-log
pc doctor --check controller,events-log --json
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--check` | stringArray |  | run only the named check(s); repeatable and comma-separated. A name matching no registered check fails the run rather than reporting an empty result |
| `--check-timeout` | duration | `1m0s` | per-check time budget; a check or its --fix remediation exceeding it is abandoned and reported as timed out (0 disables) |
| `--fix` | bool |  | attempt automatic repairs and safe mechanical migrations |
| `--json` | bool |  | emit structured JSON instead of human-readable output |
| `-v`, `--verbose` | bool |  | show extra diagnostic details |

## pc dolt-cleanup

pc dolt-cleanup is the Go-side implementation of the operational Dolt
cleanup tool. It resolves the Dolt server port via the AD-04 chain
(--port &gt; city dolt.port &gt; live managed dolt [runtime handle, then
process table] &gt; 3307); .beads/dolt-server.port is a bd compatibility
status file and is never consulted for endpoint selection (it is read
protect-only, to fence a recorded port, when live resolution is
unavailable). It drops stale test/agent
databases, calls DOLT_PURGE_DROPPED_DATABASES to reclaim disk, and
reaps orphaned dolt sql-server processes left over from leaked test
harnesses. Invalid explicit ports, invalid city port settings, and
live-resolution errors (ambiguous listeners, discovery failures) fail
closed before cleanup stages run; only a clean live-resolution miss can
reach the legacy default. The legacy default is a connection fallback
only; it does not protect port 3307 from orphan-process reaping.

Dry-run by default. Pass --force to actually drop, purge, and kill.
Pass --max-orphan-dbs with --force to refuse all destructive cleanup
stages if the live apply-time stale database count exceeds the
scan-time threshold. The default 0 disables this guard; negative values
are rejected before any city lookup or cleanup stage runs.
Protection is conservative and checked first: active rig dolt servers (matched
by listening port), registered rig databases, and active test temp roots are
always protected, and any process whose state cannot be determined degrades to
protected. A dolt sql-server is reaped only when its scope is provably gone —
its working directory is an unlinked inode (the kernel "(deleted)" cwd marker),
or its --config path is on the test-config-path allowlist (/tmp/Test*,
os.TempDir()/Test*, known Plasma City test prefixes, ~/.gotmp/Test*,
/var/tmp/gotmp/Test*, $GOTMPDIR/Test*). A server
whose --config has merely vanished while its working directory is still live is
protected, not reaped, until an operator confirms; a lone missing-config
observation is not proof of scope deletion. See the PROTECTED section of the
report. Destructive drops are limited to known stale test database name
shapes and conservative SQL identifier characters; skipped stale matches
are reported in dropped.skipped. Rig dolt_database names used for purge
must use the same identifier shape: ASCII letters, digits, underscores,
and non-leading hyphens. Missing or silent rig metadata disables forced
drop/purge because the live database name cannot be proven safe.

JSON envelope schema is stable: pc.dolt.cleanup.v1. Automation that
uses --json must inspect summary.errors_total and errors, and must also
refuse to invoke --force when dry-run force_blockers is non-empty.
force_blockers reports conditions that would block forced cleanup without
incrementing errors_total. The rig-protection blocker is intentionally
global: missing or silent rig metadata prevents forced drop/purge because
the command cannot prove all registered rig databases are protected.
Cleanup stage errors are reported in the envelope even when the command
can still return successfully after emitting the report.

```
pc dolt-cleanup [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--force` | bool |  | actually drop, purge, and kill orphaned resources (default: dry-run) |
| `--json` | bool |  | emit JSON envelope (pc.dolt.cleanup.v1) |
| `--max-orphan-dbs` | int |  | with --force, refuse cleanup when live stale database count exceeds this limit |
| `--port` | string |  | override the resolved Dolt port |
| `--probe` | bool |  | TCP-probe the resolved port; fail if unreachable |

## pc event

Event operations

```
pc event
```

| Subcommand | Description |
|------------|-------------|
| [pc event emit](#pc-event-emit) | Emit an event to the city event log |

## pc event emit

Record a custom event to the city event log.

Best-effort: always exits 0 so bead hooks never fail. Supports
attaching arbitrary JSON payloads. JSON summaries report whether submission to
the configured provider was attempted; the event bus does not acknowledge
durable persistence.

```
pc event emit <type> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--actor` | string |  | Actor name (default: $PC_ALIAS, else $PC_AGENT, else $PC_SESSION_ID, else "human") |
| `--bead-payload` | string |  | Best-effort bead ID fallback for hook payloads |
| `--json` | bool |  | emit JSON summary |
| `--message` | string |  | Event message |
| `--payload` | string |  | JSON payload to attach to the event |
| `--subject` | string |  | Event subject (e.g. bead ID) |

## pc events

Show events from the PC API with optional filtering.

The API is the source of truth for both city-scoped and supervisor-scoped
events. In a city directory (or with --city), this command reflects the
city's /v0/city/&#123;cityName&#125;/events and /stream endpoints. Without a city in
scope, it reflects the supervisor's /v0/events and /stream endpoints.

List, watch, and follow output are always JSON Lines. Each line is one API
DTO or SSE envelope.

```
pc events [flags]
```

**Example:**

```
pc events
pc events --type bead.created --since 1h
pc events --watch --type convoy.closed --timeout 5m
pc events --follow
pc events --seq
pc events --follow --after-cursor city-a:12,city-b:9
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--after` | uint64 |  | Resume from this city event sequence number (city scope only) |
| `--after-cursor` | string |  | Resume from this supervisor event cursor (supervisor scope only) |
| `--api` | string |  | PC API server URL override (auto-discovered by default) |
| `--follow` | bool |  | Continuously stream events as they arrive |
| `--payload-match` | stringArray |  | Filter by payload field (key=value or key.subkey=value, repeatable) |
| `--seq` | bool |  | Print the current head cursor and exit |
| `--since` | string |  | Show events since duration ago (e.g. 1h, 30m) |
| `--timeout` | string | `30s` | Max wait duration for --watch (e.g. 30s, 5m) |
| `--type` | string |  | Filter by event type (e.g. bead.created) |
| `--watch` | bool |  | Block until matching events arrive (exits after first match or buffered replay) |

| Subcommand | Description |
|------------|-------------|
| [pc events reemit-execution](#pc-events-reemit-execution) | Project one graph execution run into event facts |
| [pc events rotate](#pc-events-rotate) | Force rotate the city event log |

## pc events reemit-execution

Project exactly one stopped local graph.v2 execution run into execution facts.

The default is a dry run. Pass --apply to append the projected snapshot to the
default city event log.

```
pc events reemit-execution --city <city> --run <run> [--apply] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--apply` | bool |  | append projected facts to the default file event log |
| `--run` | string |  | graph.v2 workflow root ID to project |

## pc events rotate

Force rotate the city event log through the running supervisor.

Output is one JSON line. Empty active logs are successful no-ops.

```
pc events rotate [flags]
```

**Example:**

```
pc events rotate
pc events rotate --wait
pc --city /path/to/city events rotate --api http://127.0.0.1:8080
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--api` | string |  | PC API server URL override (auto-discovered by default) |
| `--wait` | bool |  | Wait for archive compression to complete before returning |

## pc extmsg

Manage bindings between external conversations (telegram, discord, ...)
and pc sessions or configured agents.

A conversation bound to an agent name survives session restarts: inbound
messages resolve a live session for the agent at delivery time, cold-waking
one when none is live. "handoff" rebinds a conversation to another agent —
the front-desk pattern: a default-routed agent inspects the conversation
and hands it to the right specialist.

These commands require the city API server; they have no local fallback.

```
pc extmsg
```

| Subcommand | Description |
|------------|-------------|
| [pc extmsg bind](#pc-extmsg-bind) | Bind a conversation to a session or configured agent |
| [pc extmsg handoff](#pc-extmsg-handoff) | Rebind a conversation to another configured agent |
| [pc extmsg unbind](#pc-extmsg-unbind) | Remove active conversation bindings |

## pc extmsg bind

Bind an external conversation to a concrete session (--session) or to a
configured agent (--agent). Agent bindings survive session restarts:
delivery resolves a live session for the agent each time, cold-waking one
when none is live. Binding an actively-bound conversation conflicts; use
"pc extmsg handoff" to rebind.

```
pc extmsg bind [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--account-id` | string | `default` | Adapter account ID |
| `--agent` | string |  | Configured agent identity to bind (mutually exclusive with --session) |
| `--conversation-id` | string |  | Provider conversation ID (required) |
| `--json` | bool |  | Output the binding record as JSON |
| `--kind` | string | `dm` | Conversation kind: dm, room, or thread |
| `--parent-conversation-id` | string |  | Parent conversation ID for thread conversations |
| `--provider` | string |  | External messaging provider (required) |
| `--scope-id` | string |  | Conversation scope (default: the city name) |
| `--session` | string |  | Session ID to bind (mutually exclusive with --agent) |

## pc extmsg handoff

Rebind an external conversation to another configured agent, replacing
the active binding. Run from inside an agent session to hand a
conversation to the right specialist — the routing judgment lives in the
agent's prompt, this verb is pure transport.

```
pc extmsg handoff [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--account-id` | string | `default` | Adapter account ID |
| `--conversation-id` | string |  | Provider conversation ID (required) |
| `--json` | bool |  | Output the binding record as JSON |
| `--kind` | string | `dm` | Conversation kind: dm, room, or thread |
| `--parent-conversation-id` | string |  | Parent conversation ID for thread conversations |
| `--provider` | string |  | External messaging provider (required) |
| `--scope-id` | string |  | Conversation scope (default: the city name) |
| `--to` | string |  | Configured agent identity to hand the conversation to (required) |

## pc extmsg unbind

Remove active external-conversation bindings. Filter by conversation
(--provider/--conversation-id), by --agent, by --session, or a
combination. At least one filter is required.

```
pc extmsg unbind [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--account-id` | string | `default` | Adapter account ID |
| `--agent` | string |  | Unbind conversations bound to this configured agent |
| `--conversation-id` | string |  | Provider conversation ID (required) |
| `--json` | bool |  | Output the removed binding records as JSON |
| `--kind` | string | `dm` | Conversation kind: dm, room, or thread |
| `--parent-conversation-id` | string |  | Parent conversation ID for thread conversations |
| `--provider` | string |  | External messaging provider (required) |
| `--scope-id` | string |  | Conversation scope (default: the city name) |
| `--session` | string |  | Unbind conversations bound to this session ID |

## pc formula

Manage and inspect formulas.

A formula is a reusable TOML method for how multi-step work should be done
(a bead is the work itself). See docs/reference/specs/formula-spec-v2.md for
the file format, the formulas v2 contract, and the [requires]
formula_compiler opt-in.

```
pc formula
```

| Subcommand | Description |
|------------|-------------|
| [pc formula cook](#pc-formula-cook) | Instantiate a formula into the current bead store |
| [pc formula list](#pc-formula-list) | List available formulas |
| [pc formula show](#pc-formula-show) | Show a compiled formula recipe |
| [pc formula version-check](#pc-formula-version-check) | Check if a bead's formula matches the current on-disk version |

## pc formula cook

Compile and instantiate a formula as real beads in the current store.

This is a low-level workflow construction tool. It creates the formula root
and all compiled step beads without routing any work.

With --attach=&lt;bead-id&gt;, the given bead gains a blocking dependency on the
sub-DAG root, so it won't close until the sub-DAG completes. This is a
"blocks" dependency only, not a parent-child relationship — the sub-DAG
root does not become a child of the attached bead (pc bd list --parent
will not find it), and convoy auto-close, which watches parent-child
children and "tracks" members rather than blocks dependents, is not
triggered by the sub-DAG completing. This is the core primitive for
late-bound DAG expansion — any agent, script, or workflow step can call it
to expand a bead into a sub-workflow at runtime.

With --attach on a v2 formula — one declaring
[requires] formula_compiler = "&gt;=2.0.0" — the invocation runs under a
per-source workflow lock and is idempotent: a repeat cook for the same
source bead reuses the live workflow instead of duplicating it, and a
conflicting live workflow from the same source is an error.

On a city that serves the graph class from its own [storage] binding, most
of --attach in CITY scope is NOT SUPPORTED YET and refuses rather than
serving. A graft is graph class whatever the formula's version — every bead
it creates carries pc.root_bead_id — so the sub-DAG belongs in the binding
while the blocking dependency belongs beside the attach bead, and a split
city cannot have both:

  * attach bead in the city's WORK ledger — refused. Writing the sub-DAG
    beside it strands graph-class beads in the work store, which pc storage
    status reports and exits non-zero on; writing it into the binding leaves
    the work store holding a blocks row naming an id it cannot resolve,
    which never clears. Representing that block across the store boundary
    needs a cross-class membership edge: ga-2orlf.
  * attach bead in the BINDING, v2 (graph.v2) formula — refused. It
    normalizes its target into a synthetic input convoy, which is a work
    bead that can live in neither store; its membership edge to the target
    would be cross-class. Same remedy: ga-2orlf.
  * attach bead in the BINDING, v1 formula — served. The sub-DAG and its
    blocking dependency are both written to the binding.
  * RIG scope (--rig, PC_RIG, or a cwd inside a rig) — served, unchanged.
    A relocation moves city-level stores only, so a rig's ledger holds both
    ends of the graft and nothing it writes can be stranded.

Single-store cities are unaffected: --attach behaves exactly as it always
has. If an earlier cook already stranded beads in a split city's work
store, copy them into the binding with
pc storage recover-stranded --from-work --fleet-stopped.

```
pc formula cook <formula-name> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--attach` | string |  | attach sub-DAG to existing bead (bead gains blocking dep on sub-DAG root) |
| `--json` | bool |  | output JSONL summary |
| `--meta` | stringArray |  | set root bead metadata after cook (key=value, repeatable) |
| `-t`, `--title` | string |  | override root bead title |
| `--var` | stringArray |  | variable substitution for formula (key=value, repeatable) |

## pc formula list

List all formulas available in the city's formula search paths.

Formulas are discovered from the well-known formulas/ directories of
city and rig pack layers, the city's own formulas/ directory, and the
rig-local formulas_dir directory. Later layers win for same-named
formulas.

```
pc formula list [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSON |

## pc formula show

Compile and display a formula recipe.

By default, shows the recipe with &#123;&#123;variable&#125;&#125; placeholders intact.
Use --var to substitute variables and preview the resolved output.

When --rig is set (or cwd is inside a rig), rig-scoped formula_vars from
city.toml are shown as "(rig default=...)" alongside each applicable var.
An explicit --city pins city scope, which has no rig-scoped formula_vars.

Examples:
  pc formula show mol-feature
  pc formula show mol-feature --var title="Auth system" --var branch=main
  pc formula show mol-polecat-work --rig mo

```
pc formula show <formula-name> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSON |
| `--var` | stringArray |  | variable substitution for preview (key=value) |

## pc formula version-check

Compare the formula content hash stored on a molecule/workflow bead
against the current on-disk formula file. Exits 0 if they match, 1 if
they diverge.

The bead must have pc.formula_hash metadata (set during instantiation).
The formula is located via the bead's Ref field and the current formula
search paths.

Use this to detect whether a running session's formula has been updated
since it was spawned.

```
pc formula version-check <bead-id> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | output result as JSON |

## pc github

GitHub integration commands

```
pc github
```

| Subcommand | Description |
|------------|-------------|
| [pc github pr](#pc-github-pr) | GitHub pull-request monitor commands |

## pc github pr

GitHub pull-request monitor commands

```
pc github pr
```

| Subcommand | Description |
|------------|-------------|
| [pc github pr backfill](#pc-github-pr-backfill) | Query configured GitHub PR readiness monitors |

## pc github pr backfill

Query configured GitHub PR readiness monitors.

The command reads [[github.pr_monitor]] entries from the resolved city
configuration, queries open pull requests from GitHub, and reports PRs that
need repair: failed checks, merge conflicts, blocked mergeability, or branches
behind their base. By default clean and pending-only PRs are omitted; pass
--all to include every observed PR.

```
pc github pr backfill [monitor-name] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--all` | bool |  | include clean and pending-only PRs |
| `--create-repair-beads` | bool |  | create deduped repair beads for actionable PRs |
| `--json` | bool |  | emit JSON |
| `--timeout` | duration | `45s` | GitHub query timeout |

## pc graph

Show the dependency graph for a set of beads or a convoy.

Resolves dependencies via the bead store and prints each bead with its
status and what blocks it. Convoys are expanded to their children
automatically. Readiness is computed within the displayed set.

By default prints a table. Use --tree for a Unicode tree view or
--mermaid for a Mermaid.js flowchart you can paste into Markdown.

```
pc graph <bead-ids|convoy-id...> [flags]
```

**Example:**

```
pc graph gc-42               # expand convoy children
pc graph gc-1 gc-2 gc-3     # arbitrary beads
pc graph gc-42 --tree        # dependency tree
pc graph gc-42 --mermaid     # Mermaid.js diagram
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | output JSONL summary |
| `--mermaid` | bool |  | output Mermaid.js flowchart |
| `--tree` | bool |  | output Unicode dependency tree |

## pc handoff

Convenience command for context handoff.

Self-handoff (default): sends mail to self. If the current session is
controller-restartable, requests a restart, pokes the controller for an
immediate reconcile tick, and returns without waiting for the controller to
act. For on-demand configured named sessions, sends mail and returns without
requesting restart: handoff intentionally leaves the user-attended session
running instead of restarting it out from under the user. The controller can
restart such a session via pc runtime request-restart; handoff deliberately
does not.

For controller-restartable sessions, equivalent to:

  pc mail send $PC_ALIAS &lt;subject&gt; [message]
  pc runtime request-restart

The command exits 0 once the restart request is durably persisted and the
controller has been signaled, even if the controller has not yet acted. If
the controller cannot be signaled, pc handoff exits 1 with a diagnostic — the
restart request itself remains durably set, so the controller still picks it
up on its next periodic reconcile tick regardless.

Auto handoff (--auto): sends mail to self and returns without requesting a
restart. This is for PreCompact hooks, where the provider is already managing
the context compaction lifecycle.

Remote handoff (--target): sends mail to a target session. If the target is
controller-restartable, kills it so the reconciler restarts it with the handoff
mail waiting. For on-demand configured named targets, sends mail and returns
without killing the session.

For controller-restartable targets, equivalent to:

  pc mail send &lt;target&gt; &lt;subject&gt; [message]
  pc session kill &lt;target&gt;

Self-handoff requires session context (PC_ALIAS or PC_SESSION_ID, plus
PC_SESSION_NAME and city context env). Remote handoff accepts a session alias
or ID. Subject is required unless --auto is set.

```
pc handoff [subject] [message] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--auto` | bool |  | Send handoff mail without requesting restart (for PreCompact hooks) |
| `--force` | bool |  | destroy a target even when it has live background subagents |
| `--hook-format` | string |  | format hook output for a provider |
| `--json` | bool |  | emit JSON summary |
| `--target` | string |  | Remote session alias or ID to handoff (kills only controller-restartable sessions) |

## pc help

Help provides help for any command in the application.
Simply type pc help [path to command] for full details.

```
pc help [command]
```

## pc hook

Finds routed work using the agent's work_query config.

Without --inject: prints normalized ready-only output, exits 0 if work exists, 1 if empty.
With --inject: silent legacy Stop-hook compatibility; skips the work query and always exits 0.
With --claim: runs the standard startup claim protocol for one work item.

		The agent is determined from $PC_AGENT or a positional argument.

```
pc hook [agent] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--claim` | bool |  | atomically claim one routed work item for the current session |
| `--drain-ack` | bool |  | with --claim, acknowledge runtime drain when no work is available |
| `--inject` | bool |  | silent legacy Stop-hook compatibility; skip work query and exit 0 |
| `--json` | bool |  | emit a JSON protocol result (always with --claim; on the discovery door only for a drain refusal) |

| Subcommand | Description |
|------------|-------------|
| [pc hook current](#pc-hook-current) | Print the work bead this session most recently claimed |
| [pc hook run](#pc-hook-run) | Run a managed hook command with a hard timeout |

## pc hook current

Prints the work bead this session most recently claimed with pc hook --claim.

The claim protocol stamps the claimed bead id onto the calling session's own
bead, because the environment alone cannot reliably name it: $PC_BEAD_ID exists
only in the controller's dispatch condition environment, never in a session
shell, and $PC_TRIGGER_BEAD_ID — exported to demand-spawned pool seats as a
pool-level spawn marker — is absent on other seats (e.g. a warm seat bound
after start) and never decides what a session claims; the pool is pull. Named
singleton sessions can carry a stale $PC_TRIGGER_BEAD_ID for their entire
lifetime, pointing at a different bead than the one currently claimed, so it
must never be consulted ahead of the claim. A formula step that must close
the bead it is running reads the stamp back here:

    BEAD_ID="$&#123;PC_BEAD_ID:-$(pc hook current --id-only)&#125;"

The calling session is taken from $PC_SESSION_ID. Exits 1 when there is no
session identity and when the session has claimed nothing, so a caller that
cannot name its bead fails loudly instead of skipping its own work.

```
pc hook current [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--id-only` | bool |  | print only the bead id, with no surrounding context |

## pc hook run

Runs a managed pc hook command in a child process with a hard timeout.

This protects provider hook callbacks from wedged data-plane commands. The
child process is the current pc executable, and &lt;pc args...&gt; are passed to it
verbatim.

```
pc hook run -- <pc args...> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--timeout` | duration | `15s` | hard timeout for the managed hook command |
| `--timeout-exit-code` | int | `124` | exit code to return when the managed hook command times out |

## pc import

Manage pack imports

```
pc import
```

| Subcommand | Description |
|------------|-------------|
| [pc import add](#pc-import-add) | Add a pack import |
| [pc import check](#pc-import-check) | Validate installed pack import state |
| [pc import credential](#pc-import-credential) | Manage pack-source git credentials |
| [pc import install](#pc-import-install) | Install imports from pack.toml and packs.lock |
| [pc import list](#pc-import-list) | List imported packs |
| [pc import prune](#pc-import-prune) | Remove unreferenced clones from the global pack cache |
| [pc import remove](#pc-import-remove) | Remove a pack import |
| [pc import status](#pc-import-status) | Report declared imports and packs.lock pins |
| [pc import upgrade](#pc-import-upgrade) | Upgrade imported packs within their constraints |
| [pc import why](#pc-import-why) | Explain why an import is present |

## pc import add

Add a pack import.

The source argument is resolved once and written as a durable [imports.&lt;name&gt;]
entry using source plus optional version. Supported sources are:

- local paths outside git worktrees: stored as plain paths, with no lock entry
- local paths inside git worktrees at HEAD: promoted to a file:// repo source
  with the pack subpath and locked to the current commit
- remote git repositories: cloned and locked; --version accepts a semver
  constraint or sha:&lt;commit&gt;
- packs published in a configured pack registry: a semver --version (or no
  --version) resolves against the registry's release entries, not git tags;
  the constraint is kept, the lock records the release version and commit,
  and the fetched content must match the release's content hash
- remote GitHub repository subpaths: use dereferenceable tree URLs such as
  https://github.com/org/repo/tree/main/packs/foo

Registry catalog handles are lookup shortcuts in this wave, not durable
[imports.*] field values. After lookup, authored TOML stores the resolved
source and optional version.

The [imports.&lt;name&gt;] table key is the local binding name. Imported package
names are display/advisory metadata and never become registry identity.

```
pc import add <source> [flags]
```

**Example:**

```
pc import add ./packs/review
pc import add https://github.com/org/repo/tree/main/packs/review --version '^1.2.0'

# For uncommitted packs inside a git worktree, edit TOML directly:
# [imports.review]
# source = "/Users/you/shared-packs/packs/review"
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--name` | string |  | Local binding name override |
| `--version` | string |  | Version constraint for git-backed imports |

## pc import check

Validate installed pack import state

```
pc import check
```

## pc import credential

Manage pack-source git credentials

```
pc import credential
```

| Subcommand | Description |
|------------|-------------|
| [pc import credential add](#pc-import-credential-add) | Register a pack-source credential |
| [pc import credential list](#pc-import-credential-list) | List registered pack-source credentials |
| [pc import credential remove](#pc-import-credential-remove) | Remove a registered pack-source credential |

## pc import credential add

Register a pack-source credential

```
pc import credential add <match> (--helper CMD | --token-file PATH | --token-env NAME | --ssh-key-file PATH) [--username NAME] [--global] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--global` | bool |  | Write $PC_HOME/credentials.toml instead of the city file |
| `--helper` | string |  | Command whose stdout is the token (executed per fetch) |
| `--ssh-key-file` | string |  | Path to an SSH private key for git@/ssh:// sources |
| `--token-env` | string |  | Name of an environment variable holding the token |
| `--token-file` | string |  | Path to a file containing the token |
| `--username` | string |  | Username sent to the remote (default x-access-token) |

## pc import credential list

List registered pack-source credentials

```
pc import credential list
```

## pc import credential remove

Remove a registered pack-source credential

```
pc import credential remove <match> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--global` | bool |  | Remove from $PC_HOME/credentials.toml instead of the city file |

## pc import install

Install imports from pack.toml and packs.lock

```
pc import install
```

## pc import list

List imported packs

```
pc import list [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--tree` | bool |  | Show the import dependency tree |

## pc import prune

Remove unreferenced clones from the machine-wide pack cache.

The pack cache (~/.pc/cache/repos) is shared by every city on the machine and
is keyed by (source, commit), so commit churn accumulates stale clones over
time. A clone is "referenced" when some city's packs.lock still pins it; prune
keeps every referenced clone and removes only the rest.

By default prune considers every city in the supervisor registry plus the city
resolved from the current directory; pass --all-cities to reference the full
registry set and ignore the current directory. Prune is a dry run unless
--apply is given. The --keep-days guard never removes an unreferenced clone
whose directory was modified more recently than N days ago, protecting
in-flight installs from a race.

```
pc import prune [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--all-cities` | bool |  | Reference every city in the supervisor registry, ignoring the current directory |
| `--apply` | bool |  | Delete unreferenced clones (default: dry run) |
| `--keep-days` | int | `7` | Never prune unreferenced clones modified within this many days |

## pc import remove

Remove a pack import

```
pc import remove <name>
```

## pc import status

Report declared imports and packs.lock pins.

Covers every import scope (root pack [imports.*], [defaults.rig.imports.*],
and rig-scoped [rigs.imports.*]) plus the full packs.lock closure and the
lockfile content hash. With --json the output is a stable machine-readable
document for drift checkers.

```
pc import status [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSON result |

## pc import upgrade

Upgrade imported packs within their constraints

```
pc import upgrade [name]
```

## pc import why

Explain why an import is present

```
pc import why <name-or-source>
```

## pc init

Create a new Plasma City workspace in the given directory. With no path, the
current directory is used only when stdin is an interactive terminal;
otherwise pass an explicit path ("." for the current directory).

Runs an interactive wizard to choose a config template and coding agent
provider. Creates the .pc/ runtime directory plus pack.toml, city.toml,
the standard top-level directories, and .template.md prompt templates, and
pins the builtin pack imports (resolved from the user-global pack cache).
Use --template with --default-provider and an explicit path to create a city
non-interactively, or --file to initialize from an existing TOML config file.

Pass --preserve-existing to keep any pre-authored pack.toml, city.toml, or
agent prompt files in the target directory (useful when bootstrapping a
committed workspace — e.g. from a bootstrap.sh shipped in the repo).

```
pc init [path] [flags]
```

**Example:**

```
pc init
pc init ~/my-city
pc init --default-provider codex ~/my-city
pc init --template minimal --default-provider codex ~/my-city
pc init --providers claude,codex --default-provider codex ~/my-city
pc init --default-provider codex --bootstrap-profile k8s-cell /city
pc init --name my-city
pc init --from ~/elan --name elan /city
pc init --file ./my-city.toml ~/bright-lights
pc init --file city.toml --preserve-existing .
pc init --template minimal --default-provider claude \
  --dolt-host db.example.com --dolt-port 4406 \
  --dolt-database bd_prj_x --dolt-project-id prj_x --no-start /city
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--allow-supervisor-mismatch` | bool |  | register the city even when the running supervisor is a different pc installation than this binary |
| `--beads-target` | string |  | beads target selector: local or external (or PC_BEADS_TARGET); give with --beads-transport. Default local. external requires --dolt-host, --dolt-port and --dolt-database (or PC_DOLT_HOST/PC_DOLT_PORT/PC_DOLT_DATABASE); bd resolves the project_id itself, so --dolt-project-id is not needed with a selector |
| `--beads-transport` | string |  | beads transport selector: direct or proxied (or PC_BEADS_TRANSPORT); give with --beads-target. Default proxied: bd owns the Dolt process, any bd read restarts it, and pc stop stops it. direct is the escape hatch and is also bd-owned (bd init --server), not the legacy pc-managed server. Every init that uses bd requires bd &gt;= 1.3.0 and &lt; 1.5.0, selector or not |
| `--bootstrap-profile` | string |  | bootstrap profile to apply for hosted/container defaults |
| `--default-provider` | string |  | default readiness-aware provider to select from --providers |
| `--dolt-database` | string |  | hosted beads project database, e.g. bd_prj_… (or PC_DOLT_DATABASE); required with --dolt-host |
| `--dolt-host` | string |  | external/hosted Dolt host for the city beads ledger (or PC_DOLT_HOST); pins the city to an external endpoint instead of bootstrapping a managed-local Dolt |
| `--dolt-port` | string |  | external/hosted Dolt port (or PC_DOLT_PORT); required with --dolt-host |
| `--dolt-project-id` | string |  | authoritative beads project_id for the identity handshake (or PC_BEADS_PROJECT_ID); derived from a bd_&lt;id&gt; --dolt-database when omitted |
| `--dolt-user` | string |  | external/hosted Dolt user (or PC_DOLT_USER); optional |
| `--file` | string |  | path to a TOML file to use as city.toml |
| `--from` | string |  | path to an example city directory to copy |
| `--json` | bool |  | emit JSON summary |
| `--name` | string |  | workspace name (default: target directory basename) |
| `--no-start` | bool |  | initialize files and imports without registering or starting the city |
| `--preserve-existing` | bool |  | keep any pre-authored pack.toml, city.toml, or agent prompt files instead of overwriting them |
| `--providers` | stringArray |  | readiness-aware providers to write to city.toml (repeatable or comma-separated) |
| `--skip-provider-readiness` | bool |  | skip provider login/readiness checks during init and continue startup |
| `--template` | string |  | non-interactive template to write: minimal, custom, or empty |
| `--yes` | bool |  | bypass the cross-city supervisor cycle confirmation prompt (warning is still printed for the audit trail) |

## pc lint

Validate a pack before merge.

pc lint &lt;pack&gt; validates the pack.toml file, reports non-fatal loader
warnings, and parses prompt templates with the same missing-key behavior used
by runtime prompt rendering. Use pc lint . to recursively find every pack.toml
below the current directory.

```
pc lint <pack> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit structured JSON report |

## pc login

Log in to a hosted Plasma City service and store a local API token.

There is no default service: pass --at &lt;url&gt; (or set PC_SERVICE_URL) to log in
to a server that implements the Plasma City Service Protocol v0. It opens a browser
to sign in; use --device for headless shells, or --token to store an existing
token. The token is stored per service under ~/.pc/credentials.json.

```
pc login [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--at` | string |  | service base URL; defaults to PC_SERVICE_URL, then the stored default (no built-in default) |
| `--device` | bool |  | use device-code login instead of browser callback login |
| `--label` | string |  | label for the minted token; defaults to &lt;user&gt;@&lt;host&gt; |
| `--no-browser` | bool |  | print the browser login URL instead of opening it |
| `--timeout` | duration | `15m0s` | maximum time to wait for interactive login |
| `--token` | string |  | existing API token to store; defaults to PC_SERVICE_TOKEN |

## pc logout

Log out of a hosted Plasma City service: revoke the session server-side, then
remove the stored token. Because the session is the only long-lived credential,
this is the kill switch for a leaked ~/.pc/credentials.json — the local token is
always removed even if the server-side revoke fails or is not yet supported.

```
pc logout [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--all` | bool |  | log out of every stored service |
| `--at` | string |  | service base URL; defaults to PC_SERVICE_URL, then the stored default (no built-in default) |

## pc mail

Send and receive messages between agents and humans.

Mail is implemented as beads with type="message". Messages have a
sender, recipient, subject, and body. Use "pc mail check --inject" in agent
hooks to deliver mail notifications into agent prompts.

```
pc mail
```

| Subcommand | Description |
|------------|-------------|
| [pc mail archive](#pc-mail-archive) | Archive one or more messages without reading them |
| [pc mail check](#pc-mail-check) | Check for unread mail (use --inject for hook output) |
| [pc mail count](#pc-mail-count) | Show total/unread message count |
| [pc mail delete](#pc-mail-delete) | Delete one or more messages (closes the beads) |
| [pc mail inbox](#pc-mail-inbox) | List unread messages (defaults to your inbox) |
| [pc mail mark-read](#pc-mail-mark-read) | Mark a message as read |
| [pc mail mark-unread](#pc-mail-mark-unread) | Mark a message as unread |
| [pc mail peek](#pc-mail-peek) | Show a message without marking it as read |
| [pc mail read](#pc-mail-read) | Read a message and mark it as read |
| [pc mail reply](#pc-mail-reply) | Reply to a message |
| [pc mail send](#pc-mail-send) | Send a message to a session alias or human |
| [pc mail thread](#pc-mail-thread) | List all messages in a thread |

## pc mail archive

Remove one or more message beads without displaying their contents.

Use this to dismiss messages without reading them. Each message is removed
and will no longer appear in mail check or inbox results. When multiple IDs
are passed, they are archived in input order.

For large advisory backlogs, use --to or --all-recipients with
--subject-prefix, --subject-contains, or --from to archive a bounded matching
slice without enumerating IDs by hand.

```
pc mail archive <id>... [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--all-recipients` | bool |  | archive matching messages across all recipients |
| `--dry-run` | bool |  | list matching messages without archiving them |
| `--empty-body` | bool |  | only archive matching messages whose body is empty |
| `--from` | string |  | archive matching unread messages from this exact sender |
| `--include-read` | bool |  | include read-but-open messages when selecting by filter |
| `--json` | bool |  | emit JSONL result |
| `--limit` | int | `100` | maximum matching messages to archive in this run |
| `--subject-contains` | string |  | archive matching unread messages whose subject contains this text |
| `--subject-prefix` | string |  | archive matching unread messages whose subject starts with this text |
| `--to` | string |  | archive matching unread messages addressed to this recipient |

## pc mail check

Check for unread mail addressed to a session alias or mailbox.

Without --inject: prints the count and exits 0 if mail exists, 1 if
empty. With --inject: outputs a &lt;system-reminder&gt; block suitable for
hook injection (always exits 0). The recipient defaults to $PC_SESSION_ID,
$PC_ALIAS, $PC_AGENT, or "human".

```
pc mail check [session] [flags]
```

**Example:**

```
pc mail check
pc mail check --inject
pc mail check mayor
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--hook-format` | string |  | format hook output for a provider |
| `--inject` | bool |  | output &lt;system-reminder&gt; block for hook injection |

## pc mail count

Show total and unread message counts for a session alias or human.
The recipient defaults to $PC_SESSION_ID, $PC_ALIAS, $PC_AGENT, or "human".

```
pc mail count [session] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSON result |

## pc mail delete

Delete one or more messages by closing the beads. Same effect as archive
but with different user intent. When multiple IDs are passed, they are
deleted in a single batch round-trip.

```
pc mail delete <id>... [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL result |

## pc mail inbox

List all unread messages for a session alias or human.

Shows message ID, sender, subject, and body in a table. The recipient defaults
to $PC_SESSION_ID, $PC_ALIAS, $PC_AGENT, or "human". Pass a session alias to view another inbox.

```
pc mail inbox [session] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSON result |

## pc mail mark-read

Mark a message as read without displaying it. The message will no longer appear in inbox results.

```
pc mail mark-read <id> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL result |

## pc mail mark-unread

Mark a message as unread. The message will appear again in inbox results.

```
pc mail mark-unread <id> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL result |

## pc mail peek

Display a message without marking it as read.

Same output as "pc mail read" but does not change the message's read status.
The message will continue to appear in inbox results.

```
pc mail peek <id> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSON result |

## pc mail read

Display a message and mark it as read.

Shows the full message details (ID, sender, recipient, subject, date, body).
The message stays in the store — use "pc mail archive" to remove it.

```
pc mail read <id> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSON result |

## pc mail reply

Reply to a message. The reply is addressed to the original sender.

Inherits the thread ID from the original message for conversation tracking.
Use --notify to request a recipient turn after replying. In a managed city,
it can request a wake for a non-running recipient.
Unread mail alone does not request a wake.
Use -s/--subject for the reply subject and -m/--message for the reply body.

```
pc mail reply <id> [-s subject] [-m body] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL result |
| `-m`, `--message` | string |  | reply body text |
| `--notify` | bool |  | request a recipient turn (including a managed wake if not running), even with earlier unread mail |
| `-s`, `--subject` | string |  | reply subject line |

## pc mail send

Send a message to a session alias or human.

Creates a message bead addressed to the recipient. The sender defaults
to $PC_SESSION_ID, $PC_ALIAS, $PC_AGENT, or "human". Use --notify to request
a recipient turn after sending. In a managed city, it can request a wake for
a non-running recipient. Unread mail alone does not request a wake.
Use --from to override the sender identity.
Use --to as an alternative to the positional &lt;to&gt; argument.
Use -s/--subject for the summary line and -m/--message for the body text.
Use --all to broadcast to all live sessions (excluding sender and "human").

Use --dedup &lt;key&gt; for repeating notifications (patrol and cooldown orders
that re-detect the same condition every run): the send is suppressed while
a previous message with the same key is still live (un-archived) in the same
mailbox, and an alias and the session behind it count as one mailbox.
Suppression exits 0. Once the recipient archives the message the stream may
alert again; senders that want a longer re-alert cadence keep their own
last-sent state. Dedup needs a provider that can query its own message
history. The built-in provider can; one that cannot sends normally and says
so on stderr, because a duplicate notification beats a dropped one.

```
pc mail send [<to>] [<body>] [flags]
```

**Example:**

```
pc mail send mayor "Build is green"
pc mail send mayor -s "Build is green"
pc mail send myrig/reviewer -s "Need investigation" -m "Attach logs from the last failed run"
pc mail send --to mayor "Build is green"
pc mail send human "Review needed for PR #42"
pc mail send worker "Priority task" --notify
pc mail send --all "Status update: tests passing"
pc mail send worker -s "disk warning" --dedup "disk-warn:hq"
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--all` | bool |  | broadcast to all live sessions (excludes sender and human) |
| `--dedup` | string |  | suppress the send while a live message with this dedup key is in the same mailbox (provider permitting) |
| `--from` | string |  | sender identity (default: $PC_SESSION_ID, $PC_ALIAS, $PC_AGENT, or "human") |
| `--json` | bool |  | emit JSONL result |
| `-m`, `--message` | string |  | message body text |
| `--notify` | bool |  | request a recipient turn (including a managed wake if not running), even with earlier unread mail |
| `-s`, `--subject` | string |  | message subject line |
| `--to` | string |  | recipient address (alternative to positional argument) |

## pc mail thread

Show all messages sharing a thread ID or message ID, ordered by time.

By default only open (not archived) messages are listed. With --all, archived
messages are kept too and marked (JSON "archived": true), so a reader sees the
whole conversation — including replies the recipient already archived.

```
pc mail thread <id> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `-a`, `--all` | bool |  | include archived messages (marked archived) |
| `--json` | bool |  | emit JSON result |

## pc maintenance

Manage periodic Dolt store maintenance (see docs/adr/0002-dolt-store-maintenance-runbook.md).

The weekly loop runs inside the supervisor process when [maintenance.dolt] enabled=true
in city.toml. 'status' shows loop state and recent runs; 'dolt-gc' triggers a manual run.

```
pc maintenance
```

| Subcommand | Description |
|------------|-------------|
| [pc maintenance dolt-gc](#pc-maintenance-dolt-gc) | Trigger a Dolt store maintenance run |
| [pc maintenance status](#pc-maintenance-status) | Show Dolt store maintenance status |

## pc maintenance dolt-gc

Trigger a Dolt store maintenance run

```
pc maintenance dolt-gc [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit machine-readable JSON |
| `--wait` | bool |  | block until the run completes (exit 1 on failure) |

## pc maintenance status

Show Dolt store maintenance status

```
pc maintenance status [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit machine-readable JSON |

## pc mcp

Inspect the projected MCP catalog for a concrete target.

Projected MCP is target-specific. Use "pc mcp list --agent &lt;name&gt;" when
the agent has a single deterministic projection target from config, or
"pc mcp list --session &lt;id&gt;" for a live session target.

```
pc mcp
```

| Subcommand | Description |
|------------|-------------|
| [pc mcp list](#pc-mcp-list) | Show projected MCP servers |

## pc mcp list

Show the precedence-resolved MCP servers that Plasma City would project into the provider-native config for one agent or session target.

```
pc mcp list [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--agent` | string |  | show the projected MCP config for this agent |
| `--json` | bool |  | Output one JSONL result record |
| `--session` | string |  | show the projected MCP config for this session |

## pc metrics

Inspect or control Plasma City command usage metrics

```
pc metrics
```

| Subcommand | Description |
|------------|-------------|
| [pc metrics example](#pc-metrics-example) | Print the fixed state-independent command-usage request example |
| [pc metrics off](#pc-metrics-off) | Disable command usage metrics and delete local queued data |
| [pc metrics on](#pc-metrics-on) | Read and accept the command-usage disclosure on a verified TTY |
| [pc metrics status](#pc-metrics-status) | Show redacted local command-usage metrics status |

## pc metrics example

Print the fixed state-independent command-usage request example

```
pc metrics example [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | write only the exact example JSON |

## pc metrics off

Disable command usage metrics and delete local queued data

```
pc metrics off
```

## pc metrics on

Read and accept the command-usage disclosure on a verified TTY

```
pc metrics on
```

## pc metrics status

Show redacted local command-usage metrics status

```
pc metrics status [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | write the redacted status as JSON |
| `--show-installation-id` | bool |  | print the stable linkable installation pseudonym with a warning |

## pc nudge

Inspect and deliver deferred nudges.

Deferred nudges are reminders that were queued because the target agent
was asleep or was not at a safe interactive boundary yet.

```
pc nudge
```

| Subcommand | Description |
|------------|-------------|
| [pc nudge drop](#pc-nudge-drop) | Dead-letter one or more pending or in-flight nudges |
| [pc nudge status](#pc-nudge-status) | Show queued and dead-letter nudges for a session |

## pc nudge drop

Dead-letter one or more pending or in-flight nudges by ID.

Each dropped nudge is terminalized through the same dead-letter path a
failed delivery attempt uses, so it lands in "pc nudge status" as dead
rather than disappearing silently. Find IDs with "pc nudge status".

Dropping an in-flight nudge dead-letters it even if it was already
injected into the session but not yet acked.

This only accepts explicit nudge IDs; it does not do bulk or age-based
selection.

```
pc nudge drop <id>... [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | Output as JSON |

## pc nudge status

Show queued and dead-letter nudges for a session.

Defaults to $PC_ALIAS or $PC_SESSION_ID when run inside a session.

```
pc nudge status [session] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | Output as JSON |

## pc order

Manage orders — scheduled or event-driven dispatch of formulas and scripts.

Orders live in flat orders/&lt;name&gt;.toml files. Each order pairs a trigger
condition (cooldown, cron, condition, event, or manual) with an action
(a formula or an exec script). The controller evaluates triggers on each
tick and dispatches work when a trigger opens.

```
pc order
```

| Subcommand | Description |
|------------|-------------|
| [pc order check](#pc-order-check) | Check which orders are due to run |
| [pc order history](#pc-order-history) | Show order execution history |
| [pc order list](#pc-order-list) | List available orders |
| [pc order run](#pc-order-run) | Execute an order manually |
| [pc order show](#pc-order-show) | Show details of an order |
| [pc order sweep-nudge-mail](#pc-order-sweep-nudge-mail) | Close stale delivered nudge beads and read mail beads |
| [pc order sweep-tracking](#pc-order-sweep-tracking) | Close stale and prune closed order-tracking beads |

## pc order check

Evaluate trigger conditions for all orders and show which are due.

Prints a table with each order's trigger, due status, and reason. Returns
exit code 0 if any order is due, 1 if none are due.

```
pc order check [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | JSON output |

## pc order history

Show execution history for orders.

Queries bead history for past order runs. Optionally filter by order
name. Use --rig to filter by rig.

The read is bounded by default: only the most recent runs are fetched.
Widen it with --limit (0 fetches every retained run) or bound it by time
with --since. On a city with a long order-run history an unbounded read
costs tens of seconds, so prefer keeping a bound when triaging.

```
pc order history [name] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | output JSONL summary |
| `--limit` | int | `50` | maximum runs to show (0 = every retained run) |
| `--rig` | string |  | rig name to filter order history |
| `--since` | string |  | only show runs from within this duration ago (e.g. 1h, 24h) |

## pc order list

List all available orders with their trigger type, schedule, and target.

Scans orders/ directories for flat .toml files defining trigger conditions,
scheduling parameters, and target pools.

```
pc order list [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSON |

## pc order run

Execute an order manually, bypassing its trigger conditions.

Formula orders instantiate a wisp from the order's formula and route it
to the configured target (if any). Exec orders run their script directly
— no wisp is created, and --json is rejected because the exec body may
write arbitrary stdout. Useful for testing orders or triggering them
outside their normal schedule.
Use --rig to disambiguate same-name orders in different rigs.
Use --var key=value (repeatable) to pass args to the order: formula orders
receive them as formula vars, exec orders as environment variables. A param
declared required in [order.params] must be supplied or the run fails.

```
pc order run <name> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | JSON output (formula orders only; rejected for exec orders) |
| `--rig` | string |  | rig name to disambiguate same-name orders |
| `--var` | stringArray |  | order arg as key=value (repeatable): formula var / exec env |

## pc order show

Display detailed information about a named order.

Shows the order name, description, formula reference, trigger type,
scheduling parameters, check command, target, and source file.
Use --rig to disambiguate same-name orders in different rigs.

```
pc order show <name> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSON |
| `--rig` | string |  | rig name to disambiguate same-name orders |

## pc order sweep-nudge-mail

Close stale delivered nudge beads and read mail beads.

Nudge beads that are past --nudge-ttl and not in the live nudge queue are
closed. Read mail beads past --mail-ttl are closed. A budget cap of 50 closes
per invocation prevents runaway sweeps under load.

Use --dry-run to log what would be closed without making any changes.
The controller watchdog also runs this sweep automatically every 5 minutes.

```
pc order sweep-nudge-mail [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--dry-run` | bool |  | log what would be closed; make no changes |
| `--mail-ttl` | duration | `1h0m0s` | min age before a read mail bead is GC'd; 0 disables the mail-close phase (default: cfg.Mail.RetentionTTL when set, else 1h0m0s) |
| `--nudge-ttl` | duration | `10m0s` | min age before a delivered nudge bead is GC'd |
| `--quiet` | bool |  | suppress success output |

## pc order sweep-tracking

Close stale open order-tracking beads and prune expired closed history.

This is intended for maintenance exec orders. It only closes tracking beads
older than --stale-after so a fresh in-flight order is not interrupted.
Closed order-tracking history is deleted after
[beads.policies.order_tracking].delete_after_close, defaulting to 7d, while
always retaining at least the latest 10 closed tracking beads per order.
The manual command runs to completion; controller startup and watchdog sweeps
use bounded cleanup to avoid spending an unbounded tick on stale work.

Use --include-wisps for operator recovery of abandoned order-run wisp
subtrees whose open descendants are also older than --stale-after. Pass one
or more scoped order names when --include-wisps is set; wisp recovery is
order-scoped to avoid scanning unrelated beads.

When the number of eligible closed-bead deletions exceeds
PC_BULK_DELETE_CONFIRM_THRESHOLD (default 20), --confirm is required to
proceed. This guard prevents accidental mass-deletes without an explicit
operator acknowledgement.

```
pc order sweep-tracking [order ...] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--confirm` | bool |  | confirm bulk deletion when eligible count &gt; PC_BULK_DELETE_CONFIRM_THRESHOLD (default 20) |
| `--dry-run` | bool |  | report stale order-tracking and order wisp beads without closing them |
| `--include-wisps` | bool |  | also close stale order-run wisp subtrees with open descendants |
| `--quiet` | bool |  | suppress success output |
| `--stale-after` | duration | `10m0s` | minimum age for an open tracking bead to be closed |

## pc pack

Manage remote pack sources that provide agent configurations.

Packs are git repositories containing pack.toml files that
define agent configurations for rigs. They are cached locally and
can be pinned to specific git refs.

```
pc pack
```

| Subcommand | Description |
|------------|-------------|
| [pc pack fetch](#pc-pack-fetch) | Clone missing and update existing remote packs |
| [pc pack list](#pc-pack-list) | Show remote pack sources and cache status |
| [pc pack registry](#pc-pack-registry) | Manage pack registries |
| [pc pack release](#pc-pack-release) | Author pack registry release metadata |

## pc pack fetch

Clone missing and update existing remote pack caches.

Fetches all configured pack sources from their git repositories,
updates the local cache, and writes a lockfile with commit hashes
for reproducibility. Automatically called during "pc start".

```
pc pack fetch
```

## pc pack list

Show configured pack sources with their cache status.

Displays each pack's name, source URL, git ref, cache status,
and locked commit hash (if available).

```
pc pack list
```

## pc pack registry

Manage configured Plasma City pack registries, inspect cached catalog entries,
authenticate to the hosted Registry, and publish packs.

Native Registry login stores a per-registry API token. When no explicit,
environment, stored native, development, or GitHub Actions credential applies,
the canonical hosted Registry uses the existing Gasworks login through
"gasworks credential-provider". Set PC_CREDENTIAL_PROVIDER to a JSON argv array
to configure that command without invoking a shell. Gasworks credentials are
never persisted by pc and are never sent to custom Registry origins.

```
pc pack registry
```

| Subcommand | Description |
|------------|-------------|
| [pc pack registry add](#pc-pack-registry-add) | Add a pack registry |
| [pc pack registry list](#pc-pack-registry-list) | List configured pack registries |
| [pc pack registry login](#pc-pack-registry-login) | Log in to Plasma City Registry |
| [pc pack registry publish](#pc-pack-registry-publish) | Submit a pack publish request |
| [pc pack registry refresh](#pc-pack-registry-refresh) | Refresh cached pack registry catalogs |
| [pc pack registry remove](#pc-pack-registry-remove) | Remove a pack registry |
| [pc pack registry requests](#pc-pack-registry-requests) | Show your Registry publish request status |
| [pc pack registry search](#pc-pack-registry-search) | Search cached pack registry catalogs |
| [pc pack registry show](#pc-pack-registry-show) | Show one pack registry entry |
| [pc pack registry whoami](#pc-pack-registry-whoami) | Show the authenticated registry account |

## pc pack registry add

Add a pack registry

```
pc pack registry add <registry-name> <source> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL result |
| `--no-validate` | bool |  | record the registry without fetching its catalog now |

## pc pack registry list

List configured pack registries

```
pc pack registry list [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL result |

## pc pack registry login

Log in to Plasma City Registry and store a local API token.

By default this opens a browser for GitHub or Google Workspace sign-in. Use
--device for headless shells, or --token to store an existing registry token.

```
pc pack registry login [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--device` | bool |  | use device-code login instead of browser callback login |
| `--label` | string | `PC CLI login` | label for the registry API token |
| `--no-browser` | bool |  | print the browser login URL instead of opening it |
| `--registry-url` | string |  | registry app base URL; defaults to PC_REGISTRY_URL, then the stored login default (no built-in default) |
| `--timeout` | duration | `15m0s` | maximum time to wait for interactive login |
| `--token` | string |  | registry API token; defaults to PC_REGISTRY_TOKEN |

## pc pack registry publish

Submit a pack publish request to Plasma City Registry.

The command requires a clean Git checkout whose current HEAD matches its
configured upstream branch, then submits the GitHub repository, commit, pack
path, pack name, and version to the registry API.

Registry pack names are scoped as &lt;github-owner&gt;/&lt;pack&gt;, where &lt;github-owner&gt;
is the lowercased GitHub owner of the source repository. [pack].name must
already carry that scoped name: the registry compares it byte-for-byte with the
requested name, and reserves unscoped names for packs it already holds a claim
for. --allow-unscoped-name submits such a legacy unscoped name anyway.

--dev-auth (localhost only) replaces all other credentials. Otherwise,
authentication precedence is --token, PC_REGISTRY_TOKEN, a complete session
cookie and CSRF-token pair from flags or the environment, a stored native
Registry token, GitHub Actions OIDC, then an external credential provider named
by PC_CREDENTIAL_PROVIDER. Use "pc pack registry login" to create a native
Registry token.

```
pc pack registry publish <path-to-pack-root> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--allow-unscoped-name` | bool |  | submit an unscoped (bare) pack name; the registry accepts these only for names it already holds a claim for |
| `--csrf-token` | string |  | registry CSRF token; defaults to PC_REGISTRY_CSRF_TOKEN |
| `--description` | string |  | release description; defaults to [pack].description |
| `--dev-auth` | bool |  | create a local dev-auth session before submitting; localhost only |
| `--dev-auth-handle` | string | `local-cli` | dev-auth handle when --dev-auth is used |
| `--dry-run` | bool |  | print the publish request without submitting |
| `--name` | string |  | registry pack name; must equal [pack].name (the registry rejects a mismatch) |
| `--ref` | string |  | release ref label; defaults to the upstream branch name |
| `--registry-url` | string |  | registry app base URL; defaults to PC_REGISTRY_URL, then the stored login default (no built-in default) |
| `--session-cookie` | string |  | registry_session cookie value or Cookie header; defaults to PC_REGISTRY_SESSION |
| `--token` | string |  | registry API token; defaults to PC_REGISTRY_TOKEN |
| `--validate` | bool | `true` | ask the registry to validate the request immediately; a rejected validation exits non-zero |
| `--version` | string |  | release version; defaults to [pack].version |

## pc pack registry refresh

Refresh cached pack registry catalogs

```
pc pack registry refresh [registry-name] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL result |

## pc pack registry remove

Remove a pack registry

```
pc pack registry remove <registry-name> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL result |

## pc pack registry requests

Show recent publish requests you submitted to Registry, or one request with its feedback comments.

This command is read-only. Use a personal Registry token; run "pc pack registry login" if you have not logged in yet.

```
pc pack registry requests [request-id] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit one JSON response object |
| `--registry-url` | string |  | registry app base URL; defaults to PC_REGISTRY_URL, then the stored login default (no built-in default) |
| `--token` | string |  | personal registry API token; defaults to PC_REGISTRY_TOKEN or stored login |

## pc pack registry search

Search cached pack registry catalogs

```
pc pack registry search [query] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--all` | bool |  | show all results |
| `--json` | bool |  | emit JSONL result |
| `--limit` | int | `50` | maximum number of results |
| `--refresh` | bool |  | refresh catalogs before searching |
| `--registry` | string |  | search only one registry |

## pc pack registry show

Show one pack registry entry

```
pc pack registry show <pack-name> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL result |
| `--refresh` | bool |  | refresh catalogs before showing |

## pc pack registry whoami

Show the Registry account for the active credential.

Explicit, environment, and stored native Registry tokens take precedence.
Otherwise pc asks the external credential provider named by
PC_CREDENTIAL_PROVIDER, without storing its credential.

```
pc pack registry whoami [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--registry-url` | string |  | registry app base URL; defaults to PC_REGISTRY_URL, then the stored login default (no built-in default) |
| `--token` | string |  | registry API token; defaults to PC_REGISTRY_TOKEN or stored login |

## pc pack release

Author pack registry release metadata, including canonical pack content hashes.

```
pc pack release
```

| Subcommand | Description |
|------------|-------------|
| [pc pack release hash](#pc-pack-release-hash) | Compute a pack release content hash |
| [pc pack release stamp](#pc-pack-release-stamp) | Stamp a registry release entry with a computed content hash |
| [pc pack release validate](#pc-pack-release-validate) | Validate registry release content hashes |
| [pc pack release verify](#pc-pack-release-verify) | Verify a pack release content hash |

## pc pack release hash

Compute a pack release content hash

```
pc pack release hash <source> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--commit` | string |  | git commit or ref to hash |
| `--path` | string |  | pack path inside the source repository |

## pc pack release stamp

Stamp a registry release entry with a computed content hash

```
pc pack release stamp <registry.toml> <pack-name> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--commit` | string |  | git commit or ref to hash and record |
| `--description` | string |  | release description |
| `--pack-description` | string |  | pack description; required when creating a new [[pack]] |
| `--path` | string |  | pack path inside the source repository |
| `--ref` | string |  | release ref to record |
| `--replace` | bool |  | replace an existing release with the same version |
| `--source` | string |  | pack source; required when creating a new [[pack]] |
| `--version` | string |  | release version to stamp |

## pc pack release validate

Validate registry release content hashes

```
pc pack release validate <registry.toml> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--include-withdrawn` | bool |  | also validate withdrawn releases |
| `--pack` | string |  | validate only one registry pack |

## pc pack release verify

Verify a pack release content hash

```
pc pack release verify <source> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--commit` | string |  | git commit or ref to verify |
| `--hash` | string |  | expected sha256:&lt;64hex&gt; content hash |
| `--path` | string |  | pack path inside the source repository |

## pc prime

Outputs the behavioral prompt for an agent.

Use it to prime any CLI coding agent with city-aware instructions:
  claude "$(pc prime mayor)"
  codex --prompt "$(pc prime worker)"

Runtime hook profiles may call `pc prime --hook`.
When agent-name is omitted, `PC_ALIAS` is used (falling back to `PC_AGENT`).

If agent-name matches a configured agent with a prompt_template,
that template is output. Otherwise outputs a default worker prompt.

Pass --strict to fail on debugging mistakes instead of silently falling
back to the default prompt. Strict errors on:

  - no city config found
  - city config fails to load
  - no agent name given (from args, PC_ALIAS, or PC_AGENT)
  - agent name not in city config (typo detection — the main use case)
  - agent's prompt_template points at a file that cannot be read

Strict does NOT error on agents whose config intentionally lacks a
prompt_template (a supported minimal config), on templates that render
to empty output from valid conditional logic, or on suspended states
(city or agent) — those are legitimate quiet states, not mistakes.

```
pc prime [agent-name] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--hook` | bool |  | compatibility mode for runtime hook invocations |
| `--hook-format` | string |  | format hook output for a provider |
| `--json` | bool |  | emit JSON summary |
| `--strict` | bool |  | fail on missing city, missing or unknown agent, or unreadable prompt_template instead of falling back to the default prompt |

## pc prompt

Subcommands for authoring agent prompt templates.

Currently the only subcommand is 'synth', which invokes the configured
provider in one-shot mode to generate a prompt template for a given role.

```
pc prompt
```

| Subcommand | Description |
|------------|-------------|
| [pc prompt synth](#pc-prompt-synth) | Generate an agent prompt template by invoking the LLM |

## pc prompt synth

Renders a meta-prompt with the given parameters, invokes the configured
provider in one-shot mode, and emits the generated prompt template.

The default behavior prints the generated prompt to stdout. Pass --write
to save it directly to &lt;city&gt;/agents/&lt;role&gt;/prompt.template.md (use --force
to overwrite an existing file).

Context type is determined by --rig:

  (no --rig)     City context. The agent is HQ-only and operates at
                 the city level (e.g. mayor, deacon). The meta-prompt
                 emphasizes coordination, dispatch, monitoring.
  --rig &lt;name&gt;   Rig context. The agent is attached to the named rig
                 (looked up in city.toml). The meta-prompt includes
                 the rig path, default branch, and project-aware
                 guidance (git operations, branch management, etc.).

Auto-detection:
  --provider     defaults to workspace.provider in city.toml

Baseline:
  The synth pulls in an existing prompt template as a refinement
  baseline so the LLM iterates on a known-good shape rather than
  designing from scratch. Resolution priority:
    1. &lt;city&gt;/agents/&lt;role&gt;/prompt.template.md     (user customization)
    2. &lt;composed pack dirs&gt;/agents/&lt;role&gt;/         (pack default)
    3. embedded prompts/&lt;role&gt;.md                  (built-in fallback)
    4. embedded prompts/mayor.md                   (structural reference,
                                                     used only when no
                                                     role-specific source
                                                     exists)

Two execution modes:

  --writer-agent ""        Direct mode (default). Spawns a one-shot
                           subprocess of the configured provider; no
                           Plasma City agent is involved. Useful for
                           bootstrap and offline-friendly invocations.

  --writer-agent &lt;name&gt;    Slingued mode. Creates a bead and slings the
                           synth as work to the named agent via the
                           mol-prompt-synth formula; the agent's
                           session reads the meta-prompt, generates the
                           prompt, and writes it to the destination.

                           Async by default — the CLI prints the bead
                           ID + destination and returns immediately;
                           use 'pc bd show &lt;id&gt;' to track progress.
                           Pass --wait to block until the agent closes
                           the bead (or --wait-timeout fires).

The output is LLM-generated. Review it carefully before relying on it.
When --write is used, a comment header records the inputs and generation
date for traceability.

```
pc prompt synth [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--city` | string |  | city path (default: auto-resolve) |
| `--force` | bool |  | with --write, overwrite the destination if it exists |
| `--meta-prompt` | string |  | override the embedded meta-prompt with a file path |
| `--provider` | string |  | target AI provider key (default: city.toml workspace.provider) |
| `--rig` | string |  | rig name from city.toml (default: empty = city/HQ context, no rig) |
| `--role` | string |  | agent role to design (required, e.g. mayor, polecat, witness) |
| `--wait` | bool |  | in slingued mode, block until the agent closes the bead |
| `--wait-timeout` | duration | `10m0s` | in slingued mode with --wait, abort after this duration |
| `--write` | bool |  | write to &lt;city&gt;/agents/&lt;role&gt;/prompt.template.md instead of stdout (direct mode only; slingued mode always writes) |
| `--writer-agent` | string |  | Plasma City agent to delegate the synth to via mol-prompt-synth (default: empty = direct mode, no agent) |

## pc ready

List ready, claimable work as a JSON array, federating the city store, the
rig stores, and — on a split city — the relocated graph store where molecule
roots, step beads and control beads live.

It is the in-process, city-wide drop-in for the single-store "bd ready" work
query, so workers and the control plane see graph-class work instead of an
authoritative-looking short answer. On a city that relocates no coordination
class it reads the one store, unchanged.

The flags mirror the "bd ready" contract the default work_query builds:
  pc ready --metadata-field "pc.routed_to=$target" --unassigned \
           --exclude-type=epic --exclude-label "hold:mayor" \
           --sort oldest --limit 20 --json

Rows are emitted in canonical ready order (priority, created_at, id) unless
--sort selects a created_at order, and --limit is applied last, so a bounded
read is the true top-N of the merged set rather than the top-N of whichever
store answered first.

Every leg is read across both storage tiers, so the wisp/ephemeral rows an
orchestration step runs as are claimable work here whether or not
--include-ephemeral is passed.

```
pc ready [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--assignee` | string |  | only work assigned to this identity |
| `--exclude-label` | stringArray |  | drop beads carrying this label (repeatable) |
| `--exclude-type` | stringArray |  | drop beads of this issue type (repeatable) |
| `--include-ephemeral` | bool |  | accept --include-ephemeral for bd-ready parity (every leg already spans the wisp tier) |
| `--json` | bool | `true` | accept --json for bd-ready parity (output is always a JSON array) |
| `--limit` | int |  | max beads to return (0 = unlimited) |
| `--metadata-field` | stringArray |  | require metadata "key=value", or bare "key" for any non-empty value (repeatable) |
| `--sort` | string |  | sort order: oldest\|newest (default: canonical ready order) |
| `--status` | string |  | list beads in this status instead of ready work: open\|in_progress\|blocked\|closed |
| `--unassigned` | bool |  | only unassigned work |

## pc register

Register a city directory with the machine-wide supervisor.

If no path is given, registers the current city (discovered from cwd).
Use --name to set the machine-local registration alias. The alias is stored
in the machine-local supervisor registry and never written back to city.toml.
When --name is omitted, the current effective city identity is used
(site-bound workspace name if present, otherwise legacy workspace.name,
otherwise the directory basename) — in every case city.toml is not modified.
Registration is idempotent — registering the same city twice is a no-op.
The supervisor is started if needed and immediately reconciles the city.

```
pc register [path] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL summary |
| `--name` | string |  | machine-local alias for this city registration |
| `--yes` | bool |  | bypass the cross-city supervisor cycle confirmation prompt (warning is still printed for the audit trail) |

## pc reload

Force the current city controller to re-read effective config and
process one reload tick without restarting the city/controller.

Reload may fetch configured remote packs before recomputing effective
config. By default, per-session restarts may still happen if normal
config drift rules require them.

With --soft, the controller accepts any detected per-session config
drift instead of draining the drifted sessions: each open session's
recorded config hash is updated to the hash the freshly reloaded
config produces for it, the matching hash breakdown is refreshed, and
any already queued config-drift drain for that session is canceled. The
immediately-following reconcile tick sees no drift and no config-drift
drains fire. Useful when editing a running city's .pc/settings.json
without disrupting in-flight work. Sessions whose template no longer
maps to a configured agent are NOT updated; normal orphan/suspended
drain handles them on the next tick.

```
pc reload [path|name] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--async` | bool |  | Return after the controller accepts the reload request |
| `--json` | bool |  | emit JSONL summary |
| `--soft` | bool |  | Accept config drift on open sessions instead of draining them |
| `--timeout` | string | `5m` | How long to wait for reload completion |

## pc restart

Restart the city by stopping it then starting it again.

Equivalent to running "pc stop" followed by "pc start". Under supervisor
mode this unregisters the city, then re-registers it and triggers an
immediate reconcile.

```
pc restart [path|name] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL summary |

## pc resume

Resume a suspended city by recording an explicit "resumed" preference
in .pc/runtime/suspension-state.json. The override sticks across city
restarts even when [workspace] declares suspended_on_start = true.

Restores normal operation: the reconciler will spawn agents again and
pc hook/prime will return work. Use "pc agent resume" to resume
individual agents, or "pc rig resume" for rigs.

```
pc resume [path|name] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL summary |

## pc rig

Manage rigs (external project directories) registered with the city.

Rigs are project directories that the city orchestrates. Each rig gets
its own beads database, agent hooks, and cross-rig routing. Agents
are scoped to rigs via their "dir" field.

```
pc rig
```

| Subcommand | Description |
|------------|-------------|
| [pc rig add](#pc-rig-add) | Register a project as a rig |
| [pc rig list](#pc-rig-list) | List registered rigs |
| [pc rig remove](#pc-rig-remove) | Remove a rig from the city |
| [pc rig restart](#pc-rig-restart) | Restart all agents in a rig |
| [pc rig resume](#pc-rig-resume) | Resume a suspended rig |
| [pc rig set-endpoint](#pc-rig-set-endpoint) | Set the canonical endpoint ownership for a rig |
| [pc rig status](#pc-rig-status) | Show rig status and agent running state |
| [pc rig suspend](#pc-rig-suspend) | Suspend a rig (reconciler will skip its agents) |

## pc rig add

Register an external project directory as a rig.

Initializes beads database, installs agent hooks if configured,
generates cross-rig routes, and appends the rig to city.toml.
If the target directory doesn't exist, it is created. Use --include
to apply a pack source that defines the rig's agent configuration;
repeat the flag to compose multiple packs for one rig. The flag is
compatibility sugar: pc rig add writes canonical rig imports.

--include takes a pack source (local path or remote URL) or a pack name: a
bundled pack ("gastown"), or a registry pack resolved from the cached
registry catalogs, including a scoped community name ("owner/pack"). A "./"
prefix or a "packs/&lt;name&gt;" token is never read as a registry name (a
bundled pack still canonicalizes, so "./gastown" resolves to the bundled
source), and an existing directory always wins over a registry pack of the
same name.

Use --name to set the rig name explicitly (default: directory basename).
Use --prefix to set the bead ID prefix explicitly (default: derived from name).
Use --default-branch to set the rig's mainline branch explicitly. By default,
pc rig add probes the repo's remote HEADs — origin first, then any other
configured remote — and falls back to the currently checked-out branch, then
stores the result in city.toml so polecats and the refinery target the right
branch without manual metadata patching. The banner reports which remote
answered, or says the branch was inferred when no remote HEAD is set.
Use --start-suspended to add the rig in a suspended state (dormant-by-default).
The rig's agents won't spawn until explicitly resumed with "pc rig resume".

Use --adopt to register a directory that already has a fully initialized
.beads/ directory (must include both metadata.json and config.yaml).
For managed-Dolt rigs, runs an idempotent config sync (registers types.custom
and other config into the DB, never destructively reinitializes). The git repo
check remains informational.

Use --no-beads to register a repository without a bead store of its own
(writes beads = "city"). Nothing is created or edited inside the repository:
no .beads/, no routes, no agent hooks, no .gitignore change. Work for it lives
in the city store; per-bead worktrees go under .pc/worktrees/&lt;rig&gt;/ and are
reaped when their city bead closes.

```
pc rig add <path> [flags]
```

**Example:**

```
pc rig add /path/to/project
pc rig add /path/to/project --name myrig
pc rig add /path/to/project --prefix r1
pc rig add /path/to/master-repo --default-branch master
pc rig add ./my-project --include gastown
pc rig add ./my-project --include packs/planner --include packs/architect
pc rig add ./my-project --include acme/planner
pc rig add ./my-project --include gastown --start-suspended
pc rig add /path/to/existing --adopt
pc rig add /path/to/company-repo --no-beads
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--adopt` | bool |  | adopt existing .beads/ directory (skip init) |
| `--allow-ephemeral` | bool |  | register the rig even though its path is on a filesystem that does not survive a restart |
| `--default-branch` | string |  | mainline branch (default: auto-detect from a remote HEAD — origin preferred — or the current branch) |
| `--git-url` | string |  | git URL to clone into a new rig on a REMOTE city (server-side provisioning) |
| `--include` | stringArray |  | pack source or pack name for rig agents (repeatable; writes canonical rig imports) |
| `--json` | bool |  | Output in JSONL format |
| `--name` | string |  | rig name (default: directory basename, or git URL basename for --git-url) |
| `--no-beads` | bool |  | register without a bead store in the repository (beads = "city"); the repository is left untouched |
| `--prefix` | string |  | bead ID prefix (default: derived from name) |
| `--request-id` | string |  | idempotency key for a remote --git-url add; reuse it to resume/retry a provision |
| `--start-suspended` | bool |  | add rig in suspended state (dormant-by-default) |

## pc rig list

List all registered rigs with their paths, prefixes, default branches, and beads status.

Shows the HQ rig (the city itself) and all configured rigs. Each rig
displays its bead ID prefix, recorded default branch when set, and whether
its beads database is initialized.

```
pc rig list [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | Output in JSON format |

## pc rig remove

Remove a rig from the current city's configuration.

Removes the rig entry from city.toml and removes its machine-local path
binding from .pc/site.toml.

```
pc rig remove <name> [flags]
```

**Example:**

```
pc rig remove myrig
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | Output in JSONL format |

## pc rig restart

Kill all agent sessions belonging to a rig.

The reconciler will restart the agents on its next tick. This is a
quick way to force-refresh all agents working on a particular project.

```
pc rig restart [name]
```

## pc rig resume

Resume a suspended rig by recording an explicit "resumed" preference
in .pc/runtime/suspension-state.json. The override sticks across city restarts
even when the rig declares suspended_on_start = true.

The reconciler will start the rig's agents on its next tick.

```
pc rig resume [name] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | Output in JSONL format |

## pc rig set-endpoint

Set the canonical endpoint ownership for a rig.

Use --inherit to make a rig derive its endpoint from the current city
topology. Use --external to pin the rig to its own external Dolt endpoint.
Use --self to mark the rig as running its own local Dolt server on
127.0.0.1 at the given --port; while the city is in managed_city mode the
command requires --force because the rig's .beads/dolt-server.port mirror
will no longer track the managed city Dolt.

This command owns the rig's canonical .beads/config.yaml topology state. It
refuses a rig whose store the beads provider owns: that rig's endpoint lives in
bd's own files and is bd's to change.

```
pc rig set-endpoint <rig> [flags]
```

**Example:**

```
pc rig set-endpoint frontend --inherit
pc rig set-endpoint frontend --external --host db.example.com --port 3307
pc rig set-endpoint frontend --external --host db.example.com --port 3307 --user agent --adopt-unverified
pc rig set-endpoint frontend --self --port 28232 --force
pc rig set-endpoint frontend --inherit --dry-run
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--adopt-unverified` | bool |  | record the endpoint without live validation |
| `--dry-run` | bool |  | show the canonical changes without writing files |
| `--external` | bool |  | set an explicit external endpoint for the rig |
| `--force` | bool |  | acknowledge conflicting managed-city state when using --self |
| `--host` | string |  | external Dolt host |
| `--inherit` | bool |  | inherit the city endpoint |
| `--json` | bool |  | Output in JSONL format |
| `--port` | string |  | external Dolt port (required with --external or --self) |
| `--self` | bool |  | mark the rig as running its own local Dolt on 127.0.0.1 |
| `--user` | string |  | external Dolt user |

## pc rig status

Show rig status and agent running state

```
pc rig status [name] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | Output in JSON format |

## pc rig suspend

Suspend a rig by recording the suspension in the runtime state file
(.pc/runtime/suspension-state.json).

All agents scoped to the suspended rig are effectively suspended —
the reconciler skips them and pc hook returns empty. The rig's beads
database remains accessible. Use "pc rig resume" to restore.

Suspension state is stored in the runtime directory, not city.toml,
so it is local to this machine and does not need to be committed.

```
pc rig suspend [name] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | Output in JSONL format |

## pc runtime

Process-intrinsic runtime operations called by agent code from within sessions.

These commands read and write session metadata to coordinate lifecycle
events (drain, restart) between agents and the controller. They are
designed to be called from within running agent sessions, not by humans.

The exception is "pc runtime check", which validates a Runtime Provider
Protocol executable — run by humans and runtime-pack CIs.

```
pc runtime
```

| Subcommand | Description |
|------------|-------------|
| [pc runtime check](#pc-runtime-check) | Validate a runtime executable against the Runtime Provider Protocol |
| [pc runtime conformance](#pc-runtime-conformance) | Run the golden RPP conformance suite against a runtime executable |
| [pc runtime drain](#pc-runtime-drain) | Signal a session to drain (wind down gracefully) |
| [pc runtime drain-ack](#pc-runtime-drain-ack) | Acknowledge drain — signal the controller to stop this session |
| [pc runtime drain-check](#pc-runtime-drain-check) | Check if a session is draining (exit 0 = draining) |
| [pc runtime heartbeat](#pc-runtime-heartbeat) | Extend idle-timeout window during a long operation |
| [pc runtime request-restart](#pc-runtime-request-restart) | Request controller restart this session (returns immediately) |
| [pc runtime undrain](#pc-runtime-undrain) | Cancel drain on a session |

## pc runtime check

Validate a runtime executable against the Runtime Provider Protocol (RPP v0).

Runs the protocol handshake, the required lifecycle round-trip
(start, is-running, stop, idempotent stop), exercises every capability
the handshake declares, and probes optional operations. Optional
operations that are absent (exit 2) are reported but never fail the
run; everything else that misbehaves does. Exits non-zero if any check
fails, so a runtime pack's CI can gate on it directly.

One exception: when the argument resolves to a pack-declared runtime whose
[runtimes.&lt;name&gt;] entry declares prompt_delivery = "nudge-fallback", the
nudge probe is reported as "required: nudge" and an absent or broken nudge
op fails the run — the declaration is smoke-tested, not trusted.

The argument is an executable (path or PATH name) or a pack-declared
runtime name: when it names a [runtimes.&lt;name&gt;] entry from the current
city's packs, the check runs against that pack's declared command.
Arguments containing a path separator, or matching an existing file,
are always treated as the executable itself.

Plasma City no longer runs RPP executables as session providers (the exec
proxy was removed with tmux); this check remains for runtime pack authors.

```
pc runtime check <name|executable> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--command` | string |  | session command sent in the start config (default "sleep 300") |
| `--session-name` | string |  | session name for the conformance round-trip (default: generated unique name) |

## pc runtime conformance

Run the golden Runtime Provider Protocol conformance suite against an
executable. Every requirement is requirement-coded (RPP-&lt;GROUP&gt;-NNN) and
mirrors the in-tree provider contract (RunProviderTests); a run that passes
every required requirement is guaranteed to behave like a plasmacity runtime.

Unlike "pc runtime check" (a lighter smoke test), each requirement is
proven to gate: the suite is kept honest by negative tests in which a
broken reference fails exactly its requirement's check.

The argument is an executable (path or PATH name) or a pack-declared
runtime name from the current city's packs. Path-like or existing-file
arguments are always the executable itself.

Use --json for a machine-readable report (CI artifacts). Exits non-zero if
any required requirement fails.

```
pc runtime conformance <name|executable> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--env` | bool |  | also run the environment-plane capability suite (env.* guarantees) |
| `--json` | bool |  | emit a machine-readable JSON report |

## pc runtime drain

Signal a session to drain — wind down its current work gracefully.

Sets a PC_DRAIN metadata flag on the session. The agent should check
for drain status periodically (via "pc runtime drain-check") and finish
its current task before exiting. Pass a session alias or ID. Use
"pc runtime undrain" to cancel.

```
pc runtime drain <name> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | Output as JSON |

## pc runtime drain-ack

Acknowledge a drain signal — tell the controller to stop this session.

Sets PC_DRAIN_ACK metadata on the session, then pokes the controller
socket so the reconciler stops the session immediately rather than on
its next patrol tick. Call this after the session has finished its
current work in response to a drain signal.

```
pc runtime drain-ack [name] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | Output as JSON |

## pc runtime drain-check

Check if a session is currently draining.

Returns exit code 0 if draining, 1 if not. Designed for use in
conditionals: "if pc runtime drain-check; then finish-up; fi". Without
arguments, uses the current session context.

```
pc runtime drain-check [name] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | Output as JSON |

## pc runtime heartbeat

Extend the idle-timeout and max-session-age windows during a long operation.

Sets held_until on the current session's bead, suppressing the idle-timeout
and max-session-age timers until the hold expires. Call this at the start of
slow operations that produce no terminal output and would otherwise trigger
a false-alarm watchdog kill.

The hold is automatically cleared by the reconciler once held_until passes.
This is the agent-facing API for the held_until bead-metadata mechanism; it
does not put the session into a suspended state or change its sleep_intent.

The default duration (45m0s) covers long-running operations.
Pass --duration to override.

```
pc runtime heartbeat [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--duration` | string |  | hold duration (e.g. 30m, 1h); default 45m0s |
| `--json` | bool |  | Output as JSON |

## pc runtime request-restart

Signal the controller to stop and restart this session.

Sets PC_RESTART_REQUESTED metadata on the session, pokes the controller for
an immediate reconcile tick, and returns without waiting. Control-plane
authority over the actual stop/start stays with the controller's reconcile
loop; this command only signals it so the request need not wait for the next
periodic patrol tick.

The command exits 0 once the restart request is durably persisted and the
controller has been signaled, even if the controller has not yet acted. If
the controller cannot be signaled, the command exits 1 with a diagnostic —
the restart request itself remains durably set, so the controller still
picks it up on its next periodic reconcile tick regardless.

This command is designed to be called from within a session context.
It emits a session.draining event before signaling the controller.

```
pc runtime request-restart
```

## pc runtime undrain

Cancel a pending drain signal on a session.

Clears the PC_DRAIN and PC_DRAIN_ACK metadata flags, allowing the
session to continue normal operation. Pass a session alias or ID.

```
pc runtime undrain <name> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | Output as JSON |

## pc service

Inspect workspace services

```
pc service
```

| Subcommand | Description |
|------------|-------------|
| [pc service doctor](#pc-service-doctor) | Show detailed workspace service status |
| [pc service list](#pc-service-list) | List workspace services |
| [pc service restart](#pc-service-restart) | Restart a workspace service |

## pc service doctor

Show detailed workspace service status

```
pc service doctor <name> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSON |

## pc service list

List workspace services

```
pc service list [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSON |

## pc service restart

Stop and restart a workspace service by name.

The controller closes the current service process and starts a fresh one.
Useful after updating pack scripts without a full city restart.

```
pc service restart <name> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | Output in JSONL format |

## pc session

Create, resume, suspend, and close persistent conversations with agents.

Sessions are conversations backed by agent templates. They can be
suspended to free resources and resumed later with full conversation
continuity.

```
pc session
```

| Subcommand | Description |
|------------|-------------|
| [pc session attach](#pc-session-attach) | Attach to (or resume) a chat session |
| [pc session close](#pc-session-close) | Close a session permanently |
| [pc session kill](#pc-session-kill) | Force-kill session runtime (reconciler restarts) |
| [pc session list](#pc-session-list) | List chat sessions |
| [pc session logs](#pc-session-logs) | Show session logs for a session |
| [pc session new](#pc-session-new) | Create a new chat session from an agent template |
| [pc session nudge](#pc-session-nudge) | Send a text message to a running session |
| [pc session peek](#pc-session-peek) | View session output without attaching |
| [pc session pin](#pc-session-pin) | Keep a session awake |
| [pc session prune](#pc-session-prune) | Close old dormant sessions |
| [pc session rename](#pc-session-rename) | Rename a session |
| [pc session reset](#pc-session-reset) | Restart a session fresh while preserving the bead |
| [pc session submit](#pc-session-submit) | Submit a message with semantic delivery intent |
| [pc session suspend](#pc-session-suspend) | Suspend a session (save state, free resources) |
| [pc session unpin](#pc-session-unpin) | Remove a session awake pin |
| [pc session wait](#pc-session-wait) | Register a dependency wait for a session |
| [pc session wake](#pc-session-wake) | Wake a session (request start and clear holds) |

## pc session attach

Attach to a running session or resume a suspended one.

If the session is active with a live tmux session, reattaches.
If the session is suspended or the tmux session died, resumes
using the provider's resume mechanism (if supported) or restarts.

Accepts a session ID (e.g., gc-42) or session alias (e.g., mayor).

```
pc session attach <session-id-or-alias>
```

## pc session close

End a conversation. Stops the runtime if active and closes the bead.

Accepts a session ID (e.g., gc-42) or session alias (e.g., mayor).

```
pc session close <session-id-or-alias> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL |

## pc session kill

Force-kill the runtime process for a session without discarding its work.

The kill syncs the session's lifecycle state to asleep and pokes the controller,
so the reconciler observes the dead process promptly and restarts the session
according to its lifecycle rules. This keeps Plasma City bead continuity: hooks,
assignments, and work still point at the same session bead. If the provider has
resume metadata, Plasma City may attempt provider resume, but
provider conversation continuity is not guaranteed; confirm it with the agent or
provider after restart.

Accepts a session ID (e.g., gc-42) or session alias (e.g., mayor).

```
pc session kill <session-id-or-alias> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--force` | bool |  | destroy a session even when it has live background subagents |
| `--json` | bool |  | emit JSONL |

## pc session list

List all chat sessions. By default shows active and suspended sessions.

```
pc session list [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | JSON output |
| `--state` | string |  | filter by state: "active", "suspended", "closed", "all" |
| `--template` | string |  | filter by template name |

## pc session logs

Show structured session log messages from a session's JSONL file.

Reads the session log, resolves the conversation DAG, and prints
messages in chronological order. Searches default paths (~/.claude/projects/)
and any extra paths from [daemon] observe_paths in city.toml.

Use --tail to print only the last N transcript entries (0 = all).
Semantics match Unix 'tail -n': '--tail 5' prints the final 5 entries,
not the first 5. A single assistant turn with multiple tool-use blocks
still counts as one entry. Compact-boundary dividers count as entries
when they fall inside the final window.

Compatibility note: before 1.0, --tail mapped to compaction segments.
As of 1.0, --tail trims the displayed transcript entry window instead.
The HTTP API's tail query parameter still uses compaction-segment
semantics.
Use -f to follow new messages as they arrive.

```
pc session logs <session> [flags]
```

**Example:**

```
pc session logs mayor
pc session logs mayor --tail 2
pc session logs gc-123 --tail 20
pc session logs gc-123 --tail 0
pc session logs s-gc-123 -f
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `-f`, `--follow` | bool |  | Follow new messages as they arrive |
| `--json` | bool |  | emit JSONL result for the bounded snapshot |
| `--tail` | int | `10` | Number of most recent transcript entries to show (0 = all; compact dividers count as entries) |

## pc session new

Create a new persistent conversation from an agent template defined
in the loaded city configuration. By default, attaches the terminal
after creation.

When --title-hint is provided without --title, the session title is
auto-generated from the hint text: a short version is set immediately
and refined by the title model in the background.

If the template config sets tmux_alias, it controls the runtime tmux
session_name. --alias still sets the public command and mail alias.

```
pc session new <template> [flags]
```

**Example:**

```
pc session new helper
pc session new helper --alias sky
pc session new helper --title "debugging auth"
pc session new helper --title-hint "fix the login redirect loop"
pc session new helper --no-attach
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--alias` | string |  | human-friendly session identifier for commands and mail |
| `--json` | bool |  | JSON output |
| `--no-attach` | bool |  | create session without attaching |
| `--title` | string |  | human-readable session title |
| `--title-hint` | string |  | text to auto-generate a session title from |
| `--wait-timeout` | duration | `2m0s` | max time to wait for the reconciler to start the session before attaching |

## pc session nudge

Send text input to a running session via the runtime provider.

The message is delivered as text content to the session's input. This is
equivalent to typing the message into the session's terminal.

Accepts a session ID or session alias. Multi-word messages are
joined automatically.

```
pc session nudge <id-or-alias> <message...> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--delivery` | string | `wait-idle` | delivery mode: immediate, wait-idle, or queue |
| `--json` | bool |  | JSON output |

## pc session peek

View session output without attaching

```
pc session peek <session-id-or-alias> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL result |
| `--lines` | int | `50` | number of lines to capture |

## pc session pin

Keep a session awake by setting its durable pin override.

Pinning does not clear suspend holds or other hard blockers. If the target is
a configured named session that has not been materialized yet, pin creates its
canonical bead so the reconciler can start it when unblocked.

```
pc session pin <session-id-or-alias> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL |

## pc session prune

Close dormant sessions older than a given age. By default only
suspended sessions are affected — active sessions are never pruned. Pass
--state to opt asleep or drained sessions into the same cleanup pass; multiple
states may be comma-separated.

```
pc session prune [flags]
```

**Example:**

```
pc session prune --before 7d
pc session prune --before 24h
pc session prune --state asleep,suspended,drained --before 1h
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--before` | string | `7d` | prune sessions older than this duration (e.g., 7d, 24h) |
| `--json` | bool |  | emit JSONL |
| `--state` | string | `suspended` | comma-separated states to prune (suspended, asleep, drained) |

## pc session rename

Rename a session

```
pc session rename <session-id-or-alias> <title> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL |

## pc session reset

Request a fresh restart for an existing session without closing its bead.

The controller stops the current runtime and starts the same session again with
fresh provider conversation state. Session identity, alias, mail, and queued
work remain attached to the existing session bead. For named sessions, reset
also clears any tripped named-session respawn circuit breaker before requesting
the fresh restart.

One case is not an in-place restart. A session whose create never completed,
is past its start lease, and has no running runtime cannot be restarted in
place, because its unfinished create is what blocks it. Reset rolls that
session back instead: it closes the bead as a failed create and releases the
alias so the controller can create a replacement. A create that is still
starting, or whose runtime is running, is never rolled back.

Accepts a session ID (e.g., gc-42) or session alias (e.g., mayor).

```
pc session reset <session-id-or-alias> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL |

## pc session submit

Submit a user message to a session without choosing provider transport details.

The runtime decides whether to wake, inject immediately, or queue the message
according to the selected semantic intent.

```
pc session submit <id-or-alias> <message...> [flags]
```

**Example:**

```
pc session submit mayor "status update"
pc session submit mayor "after this run, handle docs" --intent follow_up
pc session submit mayor "stop and do this instead" --intent interrupt_now
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--intent` | string | `default` | submit intent: default, follow_up, or interrupt_now |
| `--json` | bool |  | JSON output |

## pc session suspend

Suspend an active session by stopping its runtime process.
The session bead persists and can be resumed later.

Accepts a session ID (e.g., gc-42) or session alias (e.g., mayor).

```
pc session suspend <session-id-or-alias> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL |

## pc session unpin

Remove only the durable pin override from a session.

Unpinning does not force an immediate stop. The reconciler will apply the
normal wake/sleep rules on its next pass.

```
pc session unpin <session-id-or-alias> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL |

## pc session wait

Register a dependency wait for a session

```
pc session wait [session-id-or-alias] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--any` | bool |  | wake when any watched bead closes (default: all) |
| `--note` | string |  | reminder text delivered when the wait is satisfied |
| `--on-beads` | stringSlice |  | bead IDs to watch |
| `--sleep` | bool |  | set wait hold so the session can drain to sleep |

## pc session wake

Request wake for a session and release user hold or crash-loop quarantine metadata.

After waking, the reconciler will start the session on its next tick
if it has wake reasons (e.g., a matching config agent). If the session
has no wake reasons, it remains asleep.

Accepts a session ID (e.g., gc-42) or session alias (e.g., mayor).

```
pc session wake <session-id-or-alias> [flags]
```

**Example:**

```
pc session wake gc-42
pc session wake mayor
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL |

## pc shell

The shell integration adds a completion hook to your shell RC file that
provides tab-completion for pc commands and flags.

Subcommands: install, remove, status.

```
pc shell
```

| Subcommand | Description |
|------------|-------------|
| [pc shell install](#pc-shell-install) | Install or update shell integration |
| [pc shell remove](#pc-shell-remove) | Remove shell integration |
| [pc shell status](#pc-shell-status) | Show shell integration status |

## pc shell install

Install or update the pc shell completion hook.

If no shell is specified, the shell is detected from $SHELL.
The completion script is written to ~/.pc/completions/ and a source line
is added to your shell RC file.

```
pc shell install [bash|zsh|fish]
```

## pc shell remove

Remove the pc shell completion hook from your shell RC file and delete the completion script.

```
pc shell remove
```

## pc shell status

Show shell integration status

```
pc shell status [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | Output one JSONL result record |

## pc skill

List skills visible to the current city.

Output includes:
  - City pack skills (skills/&lt;name&gt;/SKILL.md under the city root)
  - Imported pack shared skills (binding-qualified, e.g. ops.code-review)
  - Compatibility bootstrap skills, when legacy implicit imports still exist
  - With --agent/--session: that agent's agents/&lt;name&gt;/skills/ catalog

The listing is a diagnostic view of what's *available*. It does not
collapse precedence, filter to agents whose provider has a vendor
sink, or predict exactly which entries the materializer will pick on
name collision. For the materialized set, inspect the
&lt;scope-root&gt;/.&lt;vendor&gt;/skills/ sink after "pc start" or run
"pc doctor" to surface collisions.

```
pc skill
```

| Subcommand | Description |
|------------|-------------|
| [pc skill list](#pc-skill-list) | List visible skills |

## pc skill list

List the current shared and agent-local visible skills, optionally scoped to an agent or session.

```
pc skill list [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--agent` | string |  | show the effective skill view for this agent |
| `--json` | bool |  | emit JSON summary |
| `--session` | string |  | show the effective skill view for this session |

## pc sling

Route a bead to a session config or agent using the target's sling_query.

The target is an agent qualified name (e.g. "mayor" or "hello-world/polecat").
The second argument is a bead ID, a formula name when --formula is set, or
arbitrary text (which auto-creates a task bead).

When target is omitted, the bead's rig prefix is used to look up the rig's
default_sling_targets (or default_sling_target) from config and one is chosen
at random. Requires --formula to have an explicit target.
Inline text also requires an explicit target.

With --formula, the formula is instantiated and its root bead is routed to
the target. v2 formulas — those declaring [requires]
formula_compiler = "&gt;=2.0.0" — start a workflow; v1 formulas
instantiate a wisp (ephemeral molecule). A v2 formula that references
&#123;&#123;convoy_id&#125;&#125; or contains a drain step requires a target convoy: route it
with pc sling &lt;target&gt; &lt;bead&gt; --on &lt;formula&gt;, or attach it with pc formula
cook --attach. Formula slings to a pool (multi-session) target are rejected
unless the compiled root is Ready-visible — a v2 workflow root or a
root-only wisp. See docs/reference/specs/formula-spec-v2.md for the formula
format and contract details.

Examples:
  pc sling my-rig/claude BL-42              # route existing bead
  pc sling my-rig/claude "write a README"   # create bead from text, then route
  pc sling mayor code-review --formula      # instantiate formula, route its root
  echo "fix login" | pc sling mayor --stdin # read bead text from stdin

```
pc sling [target] <bead-or-formula-or-text> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `-n`, `--dry-run` | bool |  | show what would be done without executing |
| `--force` | bool |  | suppress warnings, allow cross-rig routing, allow formulas v2 workflow replacement, and for direct bead routes dispatch even if the bead does not resolve in the local store |
| `-f`, `--formula` | bool |  | treat argument as formula name |
| `--json` | bool |  | Output dispatch result in JSON format |
| `--merge` | string |  | merge strategy: direct, mr, or local |
| `--no-convoy` | bool |  | skip auto-convoy creation |
| `--no-formula` | bool |  | suppress default formula (route raw bead) |
| `--nudge` | bool |  | nudge target after routing |
| `--on` | string |  | attach wisp from formula to bead before routing |
| `--owned` | bool |  | mark auto-convoy as owned (skip auto-close) |
| `--reassign` | bool |  | clear any existing human assignee before routing (for human→pool handoff) |
| `--scope-kind` | string |  | logical workflow scope kind for formulas v2 launches |
| `--scope-ref` | string |  | logical workflow scope ref for formulas v2 launches |
| `--stdin` | bool |  | read bead text from stdin (first line = title, rest = description) |
| `-t`, `--title` | string |  | wisp root bead title (with --formula or --on) |
| `--var` | stringArray |  | variable substitution for formula (key=value, repeatable) |

## pc start

Start the city under the machine-wide supervisor.

Requires an existing city bootstrapped by "pc init". Fetches remote
packs as needed, registers the city with the machine-wide supervisor,
ensures the supervisor is running, and triggers immediate reconciliation.
Use "pc supervisor run" for foreground operation.

```
pc start [path|name] [flags]
```

**Example:**

```
pc start
pc start ~/my-city
pc start --dry-run
pc supervisor run
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--allow-supervisor-mismatch` | bool |  | start even when the running supervisor is a different pc installation than this binary |
| `-n`, `--dry-run` | bool |  | preview what agents would start without starting them |
| `--json` | bool |  | emit JSONL summary |
| `--no-auto-restart` | bool |  | detect supervisor binary drift but do not auto-restart; exits non-zero on drift |
| `--verbose` | bool |  | disable warning deduplication and print every supervisor warning |

## pc status

Shows a city-wide overview: controller state, suspension,
all agents with running status, rigs, and a summary count.

```
pc status [path|name] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--format` | string |  | Output format: text or json |
| `--json` | bool |  | Output in JSON format |

## pc stop

Stop all agent sessions in the city with graceful shutdown.

Sends interrupt signals to running agents, waits for the configured
shutdown timeout, then force-kills any remaining sessions. Also stops
the Dolt server and cleans up orphan sessions. If a controller is
running, delegates shutdown to it.

If the city is registered with the machine-wide supervisor, stop also
unregisters it (equivalent to a following "pc unregister") — the city
will not be found by name or auto-started again until it is re-registered
with "pc register". Use "pc unregister" directly to remove a registration
without stopping sessions.

pc stop reports "City stopped." only when it could confirm that every
session stopped. If it could not list the runtime's sessions completely,
or could not check whether a session is still running, it names what it
could not verify, still stops every session it did see, and exits
non-zero; a supervisor registration is restored. Resolve the reported
error and run pc stop again.

Use --timeout=DURATION to cap the wall-clock time pc stop will spend
before giving up; the default budgets configured session interrupt and
stop waves, the configured shutdown grace wait, and a second orphan
cleanup pass. Use --force to skip the interrupt grace period and go
straight to kill.

```
pc stop [path|name] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--force` | bool |  | skip the interrupt grace period and force-kill all sessions immediately |
| `--json` | bool |  | emit JSONL summary |
| `--timeout` | duration | `0s` | wall-clock cap for the stop sequence (0 = derive from city config) |

## pc storage

Move this city's storage-class layout, and report on it.

These are operator commands. Nothing here runs on boot: a city whose
[storage.classes] name a binding it has not converged on refuses to start and
names the migrate command, because the source's writer set is something an
operator arranges rather than something a program can observe.

```
pc storage
```

| Subcommand | Description |
|------------|-------------|
| [pc storage migrate](#pc-storage-migrate) | Migrate this city's infrastructure classes onto their configured binding |
| [pc storage preflight](#pc-storage-preflight) | Report what the migration would refuse, without migrating (read-only) |
| [pc storage recover-stranded](#pc-storage-recover-stranded) | Copy stranded infrastructure beads from the work store into the converged binding |
| [pc storage repair-sequence](#pc-storage-repair-sequence) | Inspect or raise a SQLite bead store's id-sequence floor |
| [pc storage status](#pc-storage-status) | Report this city's storage-class layout (read-only) |

## pc storage migrate

Copy this city's infrastructure-class beads out of the work store and into
the binding [storage.classes] assigns them to, then clear the work store's
copies.

Every bead is copied with its id and its within-class dependency topology
preserved, proven field-equal against a closed and reopened destination, and
then recorded in a proven-copy manifest and a convergence marker. Nothing in
the work store changes before the marker, so a rollback before cutover is a
config edit with no data recovery step.

Past the marker the binding is the only authoritative copy, so the work
store's now-stale copies are cleared: each is written to a backup beside the
manifest (infra.retained-source.jsonl), the backup is re-read and proven equal
to the rows it records, and only then are the rows removed. A work bead whose
blocking dependency the binding has already satisfied is released; every other
cross-store edge is kept.

Run it again on a converged city to repair one that still holds its copies —
a city migrated by an earlier build, or a clear that was interrupted. Boot
refuses such a city and names this command.

--from-backup re-copies a binding whose database is gone from that backup
instead of from the work store, which no longer holds the slice.

The move refuses while a writer can reach the source. This binary can prove the
absence of a controller and cannot prove the absence of anything else, so that
half is an explicit operator attestation.

```
pc storage migrate [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--fleet-stopped` | bool |  | attest that every writer that can reach this city's work store is stopped — not just its controller, which this command proves on its own |
| `--from-backup` | bool |  | re-copy a binding whose database is gone from the retained-source backup |
| `--from-work` | bool |  | migrate the infrastructure classes out of this city's work store |

## pc storage preflight

Run every check pc storage migrate --from-work runs and report what it
finds — without copying anything, creating anything, taking the migration guard,
or publishing any event.

This is for deciding whether the window you are about to take will be spent
migrating or spent reading a refusal. It runs against a LIVE city: a controller
serving this city is reported by PID rather than refused, because stopping it is
the next thing you were going to do anyway.

It resolves its destination from [storage.classes], so it has nothing to check
until that section names a binding. On a city with no infrastructure split it
reports exactly that and exits non-zero — author the split first.

It exits non-zero when the migration would refuse for a reason you have to go
and fix first. That is a different question from pc storage status,
which exits non-zero whenever the city is not yet serving from its binding — the
ordinary state of every city with a cutover still ahead of it.

One condition is never checked here, because no process can check it:
--fleet-stopped attests that every writer that can reach this city's work store is stopped — not just its controller, which this command proves on its own.

```
pc storage preflight
```

## pc storage recover-stranded

Copy the infrastructure beads a converged city's proven copy never carried
out of the retained work store and into the binding that is already serving.

This is the recovery the stranded-write refusal names. It is additive: it moves
only ids the binding does not hold and the proven-copy manifest does not record,
it deletes nothing from either store, and it extends the manifest only after
every moved bead has been proven equal against a closed and reopened
destination. A bead whose class it cannot state is named and left where it is.

It refuses on a city that has NOT converged — the whole copy is still owed
there, and `pc storage migrate --from-work` is what owes it. It is not that
command run twice: the migration is one-shot on purpose, and forcing it to
re-copy would re-import a serving binding from a source that no longer holds
what the binding does.

The recovered beads stay in the work store until the migration is run again,
which clears them exactly as it clears the cutover's own copies.

```
pc storage recover-stranded [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--dry-run` | bool |  | report the gap and write the dump without touching the binding or the manifest |
| `--dump` | string |  | write every stranded bead and its source dep edges to this JSON file before any write |
| `--fleet-stopped` | bool |  | attest that every writer that can reach this city's work store is stopped — not just its controller, which this command proves on its own |
| `--from-work` | bool |  | recover the stranded infrastructure beads out of this city's work store |

## pc storage repair-sequence

Inspect or raise the persisted id-sequence floor of a SQLite bead store.

Without --floor this is read-only: it reports the persisted floor and the
highest auto-minted id the store still holds, and whether minting is refused
because a negative "&lt;prefix&gt;--&lt;n&gt;" id ranks above the floor.

A negative id above the floor usually means an older build wrapped the
sequence past 9223372036854775807. It can also come from a copy or import that
pinned "&lt;prefix&gt;--&lt;n&gt;" ids into a store that never wrapped. If those rows are
stray duplicates, do not raise the floor: delete every "&lt;prefix&gt;--&lt;n&gt;" row
above the floor, not only the one the report names, and reopen the store
(restart the processes serving it), and minting resumes in the positive range.
Deleting destroys those beads, so if any of them is a real bead, raise the
floor instead.

With --floor=N it persists N as the floor, so the next auto id is N+1. Pick N
at or above the highest id EVER issued under the prefix — deleted beads are no
longer in the store, so derive it from the event log and dispatcher traces. The
command refuses to lower the persisted floor and refuses N below the highest
auto id present.

Ids are ordered 1 &lt; ... &lt; 9223372036854775807 &lt; -9223372036854775808 &lt; ... &lt; -1.
On a store an older build wrapped, the positive range is spent: pass a NEGATIVE
floor above every "&lt;prefix&gt;--&lt;n&gt;" id ever issued, and allocation continues
upward toward -1 without re-entering the positive range. That cannot be
undone. Builds without this fix refuse to open a store whose floor is negative.

Before repairing a wrapped store, stop every process serving it that runs a
build without this fix, so none keeps minting wrapped ids past the floor you
pick. After a floor raise, processes on this build need no restart: one that
refuses to mint resumes at its next mint once the floor covers the store.

The store defaults to this city's SQLite infrastructure binding; --dir names
any other store directory (the directory holding beads.sqlite).

```
pc storage repair-sequence [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--dir` | string |  | store directory holding beads.sqlite (default: this city's SQLite infrastructure binding) |
| `--floor` | string |  | new floor (int64, may be negative); omit to only report |
| `--prefix` | string | `gcg` | auto-id prefix whose sequence to inspect or repair |

## pc storage status

Report which binding serves each storage class, whether this city has
converged onto it, and what the retained source and the binding each hold.

This path is read-only against a LIVE city: it creates no directory, database,
write-ahead log, shared-memory index, schema, marker or manifest. It does not
open the binding's engine unless that database already exists, because opening
it would create the very database the report is being asked about.

It exits non-zero when the city is configured for a binding it has not
converged on, so a deployment script can gate on it. That is the ordinary state
of every city with a cutover still ahead of it, and it is NOT a fault report: a
non-zero status here says the migration has not run, not that it would fail. To
find out whether it would fail, run `pc storage preflight`, which rehearses
every check the migration makes without migrating.

```
pc storage status
```

## pc supervisor

Manage the machine-wide supervisor.

The supervisor manages all registered cities from a single process,
hosting a unified API server. Use "pc init", "pc start", or "pc register"
to add cities.

```
pc supervisor
```

| Subcommand | Description |
|------------|-------------|
| [pc supervisor install](#pc-supervisor-install) | Install the supervisor as a platform service |
| [pc supervisor logs](#pc-supervisor-logs) | Tail the supervisor log file |
| [pc supervisor reload](#pc-supervisor-reload) | Trigger immediate reconciliation of all cities |
| [pc supervisor run](#pc-supervisor-run) | Run the machine-wide supervisor in the foreground |
| [pc supervisor start](#pc-supervisor-start) | Start the machine-wide supervisor in the background |
| [pc supervisor status](#pc-supervisor-status) | Check if the supervisor is running |
| [pc supervisor stop](#pc-supervisor-stop) | Stop the machine-wide supervisor |
| [pc supervisor uninstall](#pc-supervisor-uninstall) | Remove the platform service |

## pc supervisor install

Install the machine-wide supervisor as a platform service that
starts on login.

```
pc supervisor install [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--force` | bool |  | overwrite an existing service unit even if it references a different pc binary |

## pc supervisor logs

Tail the machine-wide supervisor log file.

Shows recent log output from background and service-managed supervisor runs.

When PC_SUPERVISOR_LOG_TEE=0 is set in this shell, the supervisor may be
writing only to the service manager's log: an existing log file is still
tailed (with a staleness warning), and when the file is absent the command
points at the service manager's log instead.

```
pc supervisor logs [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `-f`, `--follow` | bool |  | follow log output |
| `-n`, `--lines` | int | `50` | number of lines to show |

## pc supervisor reload

Send a reload signal to the running supervisor, causing it to
immediately re-read the registry and reconcile all cities. Use this
after killing a child process to force the supervisor to detect the
change and restart it without waiting for the next patrol tick.

```
pc supervisor reload [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL summary |

## pc supervisor run

Run the machine-wide supervisor in the foreground.

This is the canonical long-running control loop. It reads ~/.pc/cities.toml
for registered cities, manages them from one process, and hosts the shared
API server.

Output is teed into ~/.pc/supervisor.log so 'pc supervisor logs' works
regardless of how the supervisor was invoked. Set PC_SUPERVISOR_LOG_TEE=0
in the supervisor's environment to disable the tee when the service manager
already captures output (e.g. a hand-managed systemd unit with
StandardOutput=journal).

```
pc supervisor run
```

## pc supervisor start

Start the machine-wide supervisor in the background.

This forks "pc supervisor run", verifies it became ready, and returns.

```
pc supervisor start [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL summary |

## pc supervisor status

Check if the supervisor is running

```
pc supervisor status [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSON |

## pc supervisor stop

Stop the running machine-wide supervisor and all its cities.

By default, returns as soon as the supervisor acknowledges the stop
request — shutdown continues asynchronously. Pass --wait to block
until the supervisor socket is no longer answering, which is what
most callers that need deterministic cleanup want (e.g., integration
tests that then expect to remove temp directories without racing
against lingering supervisor / controller subprocesses).

Stopping the supervisor also stops the platform service that manages
it, and stop exits non-zero when that fails; with --wait, pc further
verifies on macOS that the launchd job is really gone before
returning, sharing the same --wait-timeout deadline as the socket
wait, and fails when it cannot confirm that. An operator stop also
disables the launchd job, so it will not come back at the next login
until 'pc supervisor install' — or 'pc start', which routes through
install — re-enables it.

When PC_SUPERVISOR_SYSTEMD_UNIT is set, stop is delegated to
'systemctl [--user] stop &lt;unit&gt;' instead of the control-socket stop.
The systemctl invocation is synchronous and bounded by --wait-timeout
whether or not --wait is set, pc then verifies a previously-running
supervisor actually exited (failing with its PID when the unit does
not manage it), and stop with nothing running still exits 1.

```
pc supervisor stop [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL summary |
| `--wait` | bool |  | Wait for the supervisor to finish stopping all managed cities and release its socket before returning |
| `--wait-timeout` | duration | `30s` | Maximum time to wait when --wait is set (in delegated mode, bounds the synchronous systemctl stop regardless of --wait) |

## pc supervisor uninstall

Remove the platform service and stop the machine-wide supervisor.

On systemd, uninstall refuses to remove an active unit when the supervisor
control socket is unavailable. Start the supervisor first so it can re-adopt
preserved sessions, then retry uninstall.

```
pc supervisor uninstall
```

## pc suspend

Suspends the city by recording an explicit "suspended" preference
in .pc/runtime/suspension-state.json (per-clone runtime state, not
committed).

This inherits downward — when the city is suspended, all agents are
effectively suspended regardless of their individual suspended fields.
The reconciler won't spawn agents, pc hook/prime return empty.

Use "pc resume" to restore.

```
pc suspend [path|name] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL summary |

## pc trace

Inspect and control the session reconciler trace stream.

Trace state is persisted locally under .pc/runtime/session-reconciler-trace
and can be managed even when the controller is offline.

```
pc trace
```

| Subcommand | Description |
|------------|-------------|
| [pc trace cycle](#pc-trace-cycle) | Show a cycle by tick id |
| [pc trace reasons](#pc-trace-reasons) | Show reason codes observed in trace records |
| [pc trace show](#pc-trace-show) | Show trace records |
| [pc trace start](#pc-trace-start) | Start or extend tracing for a template |
| [pc trace status](#pc-trace-status) | Show trace arms and stream state |
| [pc trace stop](#pc-trace-stop) | Stop tracing for a template |
| [pc trace tail](#pc-trace-tail) | Follow trace records |

## pc trace cycle

Show a cycle by tick id

```
pc trace cycle [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--tick` | string |  | tick id to display |

## pc trace reasons

Show reason codes observed in trace records

```
pc trace reasons [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--since` | string |  | show reasons since duration ago |
| `--template` | string |  | exact normalized template selector |

## pc trace show

Show trace records

```
pc trace show [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSON result |
| `--reason` | string |  | filter by reason code |
| `--since` | string |  | show records since duration ago |
| `--template` | string |  | exact normalized template selector |
| `--tick` | string |  | filter by tick id |
| `--trace-id` | string |  | filter by trace id |
| `--type` | string |  | filter by record type |

## pc trace start

Start or extend tracing for a template

```
pc trace start [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--auto` | bool |  | mark the arm as auto-triggered |
| `--for` | string | `15m` | trace arm duration (e.g. 15m) |
| `--level` | string | `detail` | trace level: baseline or detail |
| `--template` | string |  | exact normalized template selector |

## pc trace status

Show trace arms and stream state

```
pc trace status [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSON result |

## pc trace stop

Stop tracing for a template

```
pc trace stop [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--all` | bool |  | remove both manual and auto arms |
| `--template` | string |  | exact normalized template selector |

## pc trace tail

Follow trace records

```
pc trace tail [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--since` | string |  | follow from duration ago |
| `--template` | string |  | exact normalized template selector |

## pc unregister

Remove a city from the machine-wide supervisor registry.

The argument may be a path to a city directory or a registered city name (as
shown by 'pc cities'); a name is resolved against the supervisor registry. An
existing local city directory of the same name takes precedence over a
registration; if a local city directory and a different registration both
exist, the name is reported as ambiguous.
If no argument is given, unregisters the current city (discovered from cwd).
If the supervisor is running, it immediately stops managing the city. Unlike
'pc register' (which is idempotent), this errors when the resolved path is not
a registered city, so it is not a silent no-op on an unknown target.

```
pc unregister [path|name] [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSONL summary |

## pc version

Print the pc version string.

Use --long to include git commit and build date metadata.

```
pc version [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSON summary |
| `-l`, `--long` | bool |  | Include git commit and build date metadata |

## pc wait

Inspect and manage durable session waits

```
pc wait
```

| Subcommand | Description |
|------------|-------------|
| [pc wait cancel](#pc-wait-cancel) | Cancel a wait |
| [pc wait inspect](#pc-wait-inspect) | Show details for a wait |
| [pc wait list](#pc-wait-list) | List durable waits |
| [pc wait ready](#pc-wait-ready) | Manually mark a wait ready |

## pc wait cancel

Cancel a wait

```
pc wait cancel <wait-id> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | Output in JSONL format |

## pc wait inspect

Show details for a wait

```
pc wait inspect <wait-id> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSON |

## pc wait list

List durable waits

```
pc wait list [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | emit JSON |
| `--session` | string |  | filter by session ID |
| `--state` | string |  | filter by wait state |

## pc wait ready

Manually mark a wait ready

```
pc wait ready <wait-id> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--json` | bool |  | Output in JSONL format |

## pc whoami

Show the authenticated hosted Plasma City account

```
pc whoami [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--at` | string |  | service base URL; defaults to PC_SERVICE_URL, then the stored default (no built-in default) |
| `--token` | string |  | API token to check; defaults to PC_SERVICE_TOKEN or the stored login |

## pc worktree

Ensure or verify agent workspace worktrees.

pc worktree is the single transactional owner for workspace provisioning.
Postconditions: the path is a direct child of the configured per-rig root and
the root of a worktree of the given repository, with the bead's uniquely named
branch checked out on an attached HEAD (never detached). Durable provenance is
stored in the worktree's private git directory and returned as JSON so callers
can atomically publish the same evidence on the bead. A new branch is created
from --base, resolved verbatim against the local repository. Failed creation
rolls back everything it created; --dry-run plans without mutating anything.

```
pc worktree
```

| Subcommand | Description |
|------------|-------------|
| [pc worktree bead](#pc-worktree-bead) | Ensure the per-bead worktree for a bead's repository and print its path |
| [pc worktree cleanup](#pc-worktree-cleanup) | Remove an owned worktree after all safety gates pass |
| [pc worktree ensure](#pc-worktree-ensure) | Ensure the worktree exists and satisfies all postconditions |
| [pc worktree verify](#pc-worktree-verify) | Verify the worktree satisfies all postconditions without mutating |

## pc worktree bead

Ensure the per-bead worktree for a bead's repository and print its path.

The bead's "repo" metadata (or --repo) names a configured rig. The worktree is
created from that rig's repository at

  &lt;city&gt;/.pc/worktrees/&lt;repo&gt;/&lt;bead-id&gt;

on branch --branch (default: &lt;bead-id&gt;), cut from --base (default: the rig's
default_branch, else the repository's current HEAD). An existing worktree at
that path is reused. The bead is stamped with work_dir and pc.work_branch so
the next session for it starts in the worktree, and the closed-bead reaper
removes it after the bead closes (all safety gates still apply).

Use it as the first step of a worker after it claims a bead:

  cd "$(pc worktree bead "$BEAD")"

Rigs registered with --no-beads (beads = "city") are the intended targets:
the bead lives in the city store and only the repository is per-rig.

```
pc worktree bead <bead-id> [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--base` | string |  | base ref for a new branch (default: rig default_branch, else HEAD) |
| `--branch` | string |  | branch to check out (default: the bead ID) |
| `--repo` | string |  | rig name to use instead of the bead's "repo" metadata |

## pc worktree cleanup

Remove an owned worktree after all safety gates pass.

Cleanup verifies the canonical repository, path, branch, and durable ownership
provenance before acting. It refuses dirty worktrees, commits reachable from no
branch, tag, or remote-tracking ref, and commits not merged into --base.
--attempt-id binds the removal to one exact provisioning attempt, so a stale
request cannot remove a workspace re-created at the same path. There is no
force mode and no recursive-filesystem fallback. An already-absent,
unregistered path is an idempotent success. With --json, safety refusals return
a structured cleanup_pending result for formula automation.

```
pc worktree cleanup [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--attempt-id` | string |  | attempt id returned by the ensure that created this worktree (required) |
| `--base` | string |  | exact base ref used for this worktree (required) |
| `--base-sha` | string |  | recorded base SHA to verify when reusing a worktree |
| `--bead` | string |  | work bead bound to this worktree (required) |
| `--branch` | string |  | branch that must be checked out (required) |
| `--creator` | string |  | mechanism creating the worktree (required) |
| `--generation` | string |  | provisioning generation fence (required) |
| `--json` | bool |  | emit the report as JSON |
| `--lifecycle` | string | `active` | worktree lifecycle state |
| `--owner` | string |  | single selected provisioning owner (required) |
| `--path` | string |  | worktree path (required) |
| `--repo` | string |  | repository directory the worktree belongs to (required) |
| `--root` | string |  | configured per-rig worktree root; path must be its direct child (required) |
| `--store-ref` | string |  | work bead store reference (required) |

## pc worktree ensure

Ensure the worktree exists and satisfies all postconditions

```
pc worktree ensure [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--base` | string |  | exact base ref used for this worktree (required) |
| `--base-sha` | string |  | recorded base SHA to verify when reusing a worktree |
| `--bead` | string |  | work bead bound to this worktree (required) |
| `--branch` | string |  | branch that must be checked out (required) |
| `--creator` | string |  | mechanism creating the worktree (required) |
| `-n`, `--dry-run` | bool |  | plan without mutating anything |
| `--generation` | string |  | provisioning generation fence (required) |
| `--json` | bool |  | emit the report as JSON |
| `--lifecycle` | string | `active` | worktree lifecycle state |
| `--owner` | string |  | single selected provisioning owner (required) |
| `--path` | string |  | worktree path (required) |
| `--repo` | string |  | repository directory the worktree belongs to (required) |
| `--root` | string |  | configured per-rig worktree root; path must be its direct child (required) |
| `--store-ref` | string |  | work bead store reference (required) |

## pc worktree verify

Verify the worktree satisfies all postconditions without mutating

```
pc worktree verify [flags]
```

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--base` | string |  | exact base ref used for this worktree (required) |
| `--base-sha` | string |  | recorded base SHA to verify when reusing a worktree |
| `--bead` | string |  | work bead bound to this worktree (required) |
| `--branch` | string |  | branch that must be checked out (required) |
| `--creator` | string |  | mechanism creating the worktree (required) |
| `--generation` | string |  | provisioning generation fence (required) |
| `--json` | bool |  | emit the report as JSON |
| `--lifecycle` | string | `active` | worktree lifecycle state |
| `--owner` | string |  | single selected provisioning owner (required) |
| `--path` | string |  | worktree path (required) |
| `--repo` | string |  | repository directory the worktree belongs to (required) |
| `--root` | string |  | configured per-rig worktree root; path must be its direct child (required) |
| `--store-ref` | string |  | work bead store reference (required) |
