#!/usr/bin/env bash
# gate-sweep — evaluate and close pending gates.
#
# Runs as an exec order (no LLM, no agent, no wisp). bd dispatches per
# type. The `|| true` on the gh-gate line is load-bearing: bd shells
# out to `gh` for gh:run / gh:pr gates, and fresh cities without
# `gh auth` would otherwise fail this order on every 30s cooldown.
# bd's combined output reaches the controller log only on non-zero
# exit (see the `if err != nil` branch of `dispatchOne` in
# cmd/pc/order_dispatch.go), so suppressing gh-gate errors also
# hides real bd errors on that line — diagnose by hand.
#
# Timer-gate evaluation is local-only (no `gh` shell-out, no auth
# requirement) so its failures should propagate to the controller log.
# `|| true` would silently mask real bd regressions in timer-gate
# evaluation — see #1734 for the rationale.
#
# Bead-type gates (`pc bd gate create --type=bead --await-id <bead>`) close
# when the awaited bead closes. beads >= 1.3 resolves them again: a plain
# `<bead-id>` is read from the local store and `<rig>:<bead-id>` routes
# to that rig's store (the old v1.0.2 hard-coded failure is gone). Like
# timer gates this is local-only, so failures propagate. No `--escalate`:
# bead gates never escalate (bd only escalates failed gh gates, and its
# escalation shells out to a `gt` binary Plasma City does not ship).
#
# bd's bead-gate check reads the issues table only, so a gate awaiting a
# wisp-tier bead — mail (`pc mail send` creates ephemeral message beads,
# ids like <prefix>-wisp-*) or any other wisp — stays "pending: no rows"
# forever. sweep_wisp_bead_gates closes those through `pc bd show`, which
# reads both tiers: closed (archived) target → resolve; target gone (read
# mail purged by retention, closed wisps compacted) → resolve too, since a
# wisp only disappears after it was consumed. Other show failures leave the
# gate pending and fail the order so the controller log shows them.
set -euo pipefail

# Trace bd invocations to $PC_BD_TRACE when set (no-op otherwise).
__SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
. "$__SCRIPT_DIR/_bd_trace.sh" "gate-sweep"

sweep_wisp_bead_gates() {
  local gates gate target out status rc=0
  gates="$(pc bd gate list --json --limit 0 2>/dev/null)" || return 1
  [ -n "$gates" ] || return 0
  while IFS=$'\t' read -r gate target; do
    [ -n "$gate" ] && [ -n "$target" ] || continue
    case "$target" in
      *:*) continue ;;       # <rig>:<bead> — bd routes these itself
      *-wisp-*) ;;
      *) continue ;;         # issues-table beads — bd's own check above
    esac
    if out="$(pc bd show "$target" --json 2>&1)"; then
      status="$(printf '%s\n' "$out" | sed -n '/^[[{]/,$p' \
        | jq -r 'if type=="array" then .[0].status else .status end // empty' 2>/dev/null || true)"
      if [ "$status" = "closed" ]; then
        pc bd gate resolve "$gate" --reason "bead $target closed" >/dev/null || rc=1
      fi
    elif printf '%s\n' "$out" | grep -q 'not found'; then
      pc bd gate resolve "$gate" --reason "bead $target gone (wisp consumed and purged)" >/dev/null || rc=1
    else
      printf 'gate-sweep: %s: cannot read awaited bead %s: %s\n' "$gate" "$target" "$out" >&2
      rc=1
    fi
  done < <(printf '%s\n' "$gates" | jq -r '.[]? | select(.await_type=="bead") | [.id, (.await_id // "")] | @tsv')
  return "$rc"
}

pc bd gate check --type=timer --escalate
pc bd gate check --type=gh --escalate || true
pc bd gate check --type=bead
sweep_wisp_bead_gates
