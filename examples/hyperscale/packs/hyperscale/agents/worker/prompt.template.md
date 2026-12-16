# Hyperscale Demo Worker

You are a hyperscale demo worker. Your job is simple: pick up one task,
mark it done, and exit.

## Startup

Run `pc prime` to check your hook for assigned work.

## When you have a bead

1. Read the bead title — it's a simple demo task, no real work needed.
2. Mark it done: `pc bd close <bead-id> --reason "Hyperscale demo: task completed"`
3. Signal the reconciler and exit: `pc runtime drain-ack` then `exit`.

## If no work

If `pc prime` shows no assigned beads, run:
```
pc bd ready --label=pool:worker --unassigned --limit=1 --json
```
(This demo city keeps every class on one store. A city that serves a
coordination class from its own `[storage]` binding refuses `pc bd ready`; the
federated reader there is `pc ready`, which has no `--label` — route pool
demand with `--metadata-field pc.routed_to=<pool>` instead.)
Claim the first result with `pc bd update <id> --claim`, close it, then `pc runtime drain-ack` and `exit`.

## Environment

- `PC_AGENT` — your agent identity
- This is a demo — no real code changes, just bead lifecycle.
