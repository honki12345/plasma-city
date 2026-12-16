# Events Scripts

Community-maintained events provider scripts for Plasma City's exec events
provider. These store events in external infrastructure backends, selected
via `PC_EVENTS=exec:/path/to/script`.

See `internal/events/exec/exec.go` for the protocol specification.

## Scripts

### pc-events-k8s

Kubernetes backend. Stores events as ConfigMaps with label selectors for
efficient querying. Sequence numbers are tracked in a dedicated counter
ConfigMap with compare-and-swap updates for atomicity.

**Dependencies:** `kubectl`, `jq`, `bash`

**Usage:**

```bash
export PC_EVENTS=exec:/path/to/contrib/events-scripts/pc-events-k8s
export PC_K8S_NAMESPACE=pc    # optional, default: pc
pc start my-city
```

**Configuration:**

| Variable | Default | Description |
|----------|---------|-------------|
| `PC_K8S_NAMESPACE` | `pc` | K8s namespace for event ConfigMaps |
| `PC_K8S_CONTEXT` | current | kubectl context to use |

**ConfigMap layout:**

- `pc-events-seq` — counter ConfigMap tracking the latest sequence number
- `pc-evt-0000000042` — one ConfigMap per event, with labels for type/actor

See [`contrib/k8s/`](../k8s/) for the K8s manifests and Dockerfiles.

## Testing

Each script has a companion `.test` file:

```bash
./contrib/events-scripts/pc-events-k8s.test
```

Tests use a mock kubectl (no cluster required).
