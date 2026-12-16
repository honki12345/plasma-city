---
title: Reconciler Debugging
description: How to use pc trace when the session reconciler behaves unexpectedly.
---

## When To Use This

Use this workflow when the session reconciler does something unexpected:

- a template does not start when you expect it to
- a session drains, restarts, or quarantines unexpectedly
- a config change appears to be ignored
- acceptance or integration tests fail in controller or lifecycle paths

The trace stream is persisted locally under `.pc/runtime/session-reconciler-trace/`.

If you see `pc convoy control --serve` warning about a legacy control-dispatcher
trace path at `${PC_CITY}/control-dispatcher-trace.log`, treat it as a rollout
action item, not just a symptom: any long-lived control-dispatcher session that
still carries that baked-in `PC_WORKFLOW_TRACE` must be restarted or recycled
after the upgrade so it picks up the watcher-safe default under
`.pc/runtime/control-dispatcher-trace.log`.

## Fast Incident Workflow

From the city root, start detail tracing on the exact normalized template:

```bash
pc trace start --template repo/polecat --for 20m
```

Arm the template even when you only suspect a pool is sitting correctly idle:
the `pool_desired.compute` / `no_demand` / `skipped` decision — the positive
evidence that the reconciler reached that template and found nothing to do — is
detail-tier, so it reaches the persisted trace only once the template is armed.

If you want live visibility while reproducing:

```bash
pc trace tail --template repo/polecat --since 5m
```

After the bug happens, collect the high-signal summary first:

```bash
pc trace status
pc trace reasons --template repo/polecat --since 20m
pc trace show --template repo/polecat --since 20m --type cycle_result --json
```

From the suspicious `cycle_result`, grab the `tick_id`, then dump the full cycle and the full time window:

```bash
pc trace cycle --tick <tick_id> > /tmp/polecat-cycle.json
pc trace show --template repo/polecat --since 20m --json > /tmp/polecat-trace.json
```

When you are done:

```bash
pc trace stop --template repo/polecat
```

## What To Send An Agent

Point the next agent at these artifacts:

- city path
- exact normalized template, for example `repo/polecat`
- what you expected and what actually happened
- approximate UTC time window
- `pc trace reasons --template <template> --since <window>`
- `/tmp/<template>-trace.json` from `pc trace show ... --json`
- suspicious `tick_id`
- `/tmp/<template>-cycle.json` from `pc trace cycle --tick ...`
- controller stdout or stderr for the same window
- `.pc/events.jsonl` for the same window
- anything under `.pc/runtime/session-reconciler-trace/quarantine/` if it exists

If a real session existed and the bug crossed into runtime behavior, also include the relevant session or provider logs.

Drain-ack stop completion is event-first: newer controllers record
`SessionStopped` with message `drain acknowledged by agent` instead of relying
on the old `Stopped drain-acked session` stdout line. Use `.pc/events.jsonl`
and the trace `operation` records as the durable signal, with stdout/stderr as
supporting diagnostics only.

## Rig-Scoped Convergence Rollback

Before rolling back a release that has created rig-scoped convergence loops,
stop active loops in each affected rig:

```bash
pc --rig <rig-name> converge list
pc --rig <rig-name> converge stop <bead-id>
```

Older controllers only watch the city/HQ convergence store. If rollback happens
with active rig-scoped convergence beads still present, those loops become
crash-orphans until a controller with rig-scoped convergence support runs again.

## How To Read The Trace

These record types are usually the fastest path to the bug:

- `cycle_result`: per-tick rollup, dropped records, reason and outcome counts
- `template_tick_summary`: why a template did or did not produce work
- `template_config_snapshot`: effective config and provenance for the tick
- `decision`: branch choices inside the reconciler
- `operation`: scale check, start, interrupt, and drain boundary calls
- `mutation`: bead or runtime writes that actually landed

## Acceptance And Integration Failures

For acceptance or integration failures, keep baseline tracing as-is and collect trace artifacts on failure. Prefer template-scoped detail tracing only for tests that intentionally exercise reconciler or lifecycle behavior.

On failure, collect at least:

```bash
pc trace status
pc trace reasons --since 15m
pc trace show --since 15m --type cycle_result --json
pc trace show --since 15m --json
```

For tests that know the target template ahead of time, arm tracing in setup:

```bash
pc trace start --template repo/polecat --for 15m
```

Then dump the template-scoped window on failure:

```bash
pc trace show --template repo/polecat --since 15m --json
```
