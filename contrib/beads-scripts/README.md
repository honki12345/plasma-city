# Beads Scripts

Community-maintained bead store provider scripts for Plasma City's exec beads
provider. These are reference implementations that wrap external bead stores.

See [Exec Beads Provider](../../docs/reference/exec-beads-provider.md)
for the protocol specification.

## Scripts

### pc-beads-br

beads_rust (`br`) backend. Wraps the `br` CLI to provide full bead store
functionality with SQLite + JSONL backing.

**Dependencies:** `br` (beads_rust), `jq`, `bash`

**Usage:**

```bash
export PC_BEADS=exec:/path/to/contrib/beads-scripts/pc-beads-br
pc start my-city
```

Or in `city.toml`:

```toml
[beads]
provider = "exec:/path/to/contrib/beads-scripts/pc-beads-br"
```

**Label conventions:**

| Convention | Purpose |
|-----------|---------|
| `parent:<id>` | Tracks parent-child relationships (Children operation) |
| `meta:<key>=<value>` | Stores metadata (SetMetadata operation) |
| `needs:<step-id>` | Tracks step dependencies within molecules |

**Lifecycle operations:**

| Operation | Behavior |
|-----------|----------|
| `ensure-ready` | Exit 2 (br uses embedded SQLite, always ready) |
| `shutdown` | Exit 2 (no server process to stop) |

**Other optional operations:**

- `mol-cook` — composed in Go by `exec.Store` using Create calls; script
  returns exit 2 (not applicable)
- `init` — not needed; run `br init` separately if required
- `config-set` — not applicable
- `purge` — not supported; use `br` CLI directly for cleanup

### pc-beads-k8s

Kubernetes beads provider. Runs `bd` inside a lightweight "beads runner"
pod (`pc-beads-runner`) via `kubectl exec`. The pod connects to Dolt
running as a StatefulSet inside the cluster — no port-forwarding needed
from the controller's laptop.

**Dependencies:** `kubectl`, `jq`, `bash`

**Container requirements:** `bd`, `jq`, `bash`, `git` (same image as agent pods).
The image must support running as non-root UID 1001 (the pod uses restricted
Pod Security Standards with `runAsUser: 1001`). Ensure `/workspace` is writable
by UID 1001 or does not require pre-existing ownership.

**Usage:**

```bash
export PC_BEADS=exec:/path/to/contrib/beads-scripts/pc-beads-k8s
export PC_K8S_IMAGE=myregistry/pc-agent:latest
pc start my-city
```

Or in `city.toml`:

```toml
[beads]
provider = "exec:/path/to/contrib/beads-scripts/pc-beads-k8s"
```

**Environment variables:**

| Variable | Default | Description |
|----------|---------|-------------|
| `PC_K8S_NAMESPACE` | `pc` | K8s namespace |
| `PC_K8S_CONTEXT` | current | kubectl context |
| `PC_K8S_IMAGE` | (required) | Container image (same as agent pods) |
| `PC_K8S_DOLT_HOST` | `dolt.gc.svc.cluster.local` | Deprecated compatibility-only override for the in-cluster managed Dolt service DNS |
| `PC_K8S_DOLT_PORT` | `3307` | Deprecated compatibility-only override for the in-cluster managed Dolt service port |
| `PC_K8S_IMAGE_PULL_SECRET` | (none) | imagePullSecrets name (omitted if empty) |
| `PC_K8S_CUSTOM_TYPES` | (none) | Custom bead types CSV for `bd config set types.custom` |

**Lifecycle operations:**

| Operation | Behavior |
|-----------|----------|
| `ensure-ready` / `start` | Create `pc-beads-runner` pod if not Running, wait for Ready, init `.beads/` |
| `shutdown` / `stop` | `kubectl delete pod pc-beads-runner` |

**Other optional operations:**

- `mol-cook` — composed in Go by `exec.Store` using Create calls; script
  returns exit 2 (not applicable)
- `purge` — not supported in Phase 1; exit 2
