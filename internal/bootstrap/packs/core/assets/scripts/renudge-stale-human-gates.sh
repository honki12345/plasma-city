#!/usr/bin/env bash
# renudge-stale-human-gates — re-mail + re-nudge the addressee of a human gate
# that has stayed OPEN past a staleness threshold, repeating on an interval.
#
# notify-on-human-gate-creation notifies the addressee ONCE, at creation. A
# human gate that is created, notified, and then left unresolved gets no
# further reminder: the creation mail scrolls off, the human forgets, and the
# only gate watcher (`pc bd gate check`) skips human gates entirely. Doctrine
# papers over the gap by hand ("a human gate open past a threshold gets
# re-nudged, repeating on the interval"); this order ships that reflex, and it
# is also the safety net for a creation notify that was undeliverable beyond
# its short lookback window.
#
# Runs as a cooldown sweep. Each run:
#   1. Enumerates OPEN gates across HQ and every rig (`pc bd gate list` is
#      open-only by default), keeping only await_type == "human" gates.
#   2. For each human gate whose last reminder is older than
#      PC_STALE_GATE_RENUDGE_INTERVAL (default 3h), re-fetches the gate,
#      re-verifies it is still an open human gate and checks it is really the
#      human's turn: a gate still waiting on an earlier step (an open blocking
#      dependency) is skipped. The threshold (PC_STALE_GATE_THRESHOLD) counts
#      from when the gate became the human's turn, not from its creation; a
#      gate seen waiting that just freed up gets one immediate "승인할 차례"
#      notice (the creation notify skips gates that are not the human's turn).
#   3. Mails a Korean notice (what to approve, the request card, its PR, a
#      dashboard link with the 승인 button) after archiving the earlier
#      notices of the same gate, so the inbox keeps one current mail per gate.
#
# Addressee resolution (first non-empty wins), identical to the creation notify
# so a gate is always re-nudged at the same address it was first notified:
#   1. the gate's assignee
#   2. pc.deferred_assignee metadata (formula/molecule gates strip the
#      assignee here at create time, molecule.go stripDeferredAssignee)
#   3. $PC_ESCALATION_RECIPIENT (default "human")
#
# Notification rides `pc mail send --notify`, which mails the addressee and
# nudges them when they are a real session — and deliberately skips the
# tmux-nudge for the "human" recipient (humans have no session to poke;
# cmd_mail.go guards `to != "human"`).
#
# Loud-fail (honki12345/plasma-city#4543): an undeliverable send surfaces to the
# controller log (stderr) and is NOT recorded, so the next sweep retries it. It
# never silently evaporates.
#
# Dedup / cadence: per-gate last-re-nudge state lives in
# $PC_PACK_STATE_DIR/renudge-stale-human-gates-state.json (city- and
# pack-scoped). An entry is refreshed on every successful re-nudge, so a live
# stale gate's entry never ages past the retention window; a resolved gate stops
# being refreshed and is pruned after PC_STALE_GATE_STATE_RETENTION. This
# retention-based prune (rather than pruning to the current open set) keeps the
# cadence memory intact across a transient per-rig enumeration failure, so a
# rig that briefly fails to list does not trigger an early re-nudge storm.
#
# Cross-rig: gates are enumerated per scope (HQ + each non-HQ rig), so the
# owning rig is known without a prefix lookup; the re-fetch is scoped with
# `--rig` (a pc flag, not a bd flag, so it routes through `pc bd`). Mail send is
# city-scoped: recipients (mayor / human / coordinators) are city-level
# identities.
#
# Runs as an exec order (no LLM, no agent, no wisp).
set -euo pipefail

__SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
. "$__SCRIPT_DIR/_bd_trace.sh" "renudge-stale-human-gates"
# shellcheck source=_human_gate.sh disable=SC1091
. "$__SCRIPT_DIR/_human_gate.sh"

# Automatic runs (controller-executed orders, no agent session) send as the
# reserved "controller" identity so the inbox shows who sent it (대시보드:
# 「도시 자동 점검」) instead of the default "human". Inside an agent session
# pc's default sender (that session) is kept.
if [ -z "${PC_SESSION_ID:-}${PC_ALIAS:-}${PC_AGENT:-}" ]; then
    MAIL_FROM_ARGS="--from controller"
else
    MAIL_FROM_ARGS=""
fi


# jq is a hard dependency: it decodes the gate list and the re-fetched gate
# record. Without it every re-nudge would be silently skipped. Fail loud.
if ! command -v jq >/dev/null 2>&1; then
    echo "renudge-stale-human-gates: jq is required but not found in PATH" >&2
    exit 1
fi

CITY="${PC_CITY:-.}"
# A human gate must have been the human's turn (open AND no longer waiting on
# an earlier step) at least this long before its FIRST reminder. The clock
# starts when the gate became the human's turn, not when it was created: a
# formula creates its approval gate up front, hours before the steps it waits
# on finish, and reminding "it awaits you" then only misleads.
THRESHOLD="${PC_STALE_GATE_THRESHOLD:-1h}"
# Minimum time between successive reminders of the same gate. Each reminder
# archives the previous notices of that gate, so the inbox keeps one current
# mail per gate rather than a pile.
RENUDGE_INTERVAL="${PC_STALE_GATE_RENUDGE_INTERVAL:-3h}"
# Dedup entries older than this are pruned so the state file stays bounded.
# Must exceed RENUDGE_INTERVAL (a live gate's entry is refreshed each re-nudge,
# so it never ages past this; only a resolved gate's entry reaches it).
RETENTION="${PC_STALE_GATE_STATE_RETENTION:-24h}"
# Human channel for gates with no resolvable assignee. escalate.sh and the
# creation notify use the same default, keeping the "notify the human" address
# consistent across all three.
ESCALATION_RECIPIENT="${PC_ESCALATION_RECIPIENT:-human}"

PACK_STATE_DIR="${PC_PACK_STATE_DIR:-${PC_CITY_RUNTIME_DIR:-$CITY/.pc/runtime}/packs/core}"
STATE_FILE="$PACK_STATE_DIR/renudge-stale-human-gates-state.json"
# Per-gate turn tracking: "<gate-id>" -> {"since": ISO the gate became the
# human's turn, "blocked": ISO last seen still waiting on an earlier step,
# "seen": ISO last observed}. Entries not observed for RETENTION are pruned.
READY_FILE="$PACK_STATE_DIR/renudge-stale-human-gates-ready.json"
mkdir -p "$PACK_STATE_DIR"

# Convert a simple Go-style duration (Ns/Nm/Nh/Nd) to whole seconds.
duration_to_seconds() {
    case "$1" in
        *d) echo $(( ${1%d} * 86400 )) ;;
        *h) echo $(( ${1%h} * 3600 )) ;;
        *m) echo $(( ${1%m} * 60 )) ;;
        *s) echo "${1%s}" ;;
        *)  echo "$1" ;;
    esac
}

# Parse an ISO-8601 UTC timestamp (e.g. 2026-07-22T13:54:16Z) to epoch seconds.
# Empty on failure so callers can skip an unparseable gate rather than misage it.
# Portable across GNU and BSD/macOS date, matching wisp-compact.sh: GNU `date -d`
# first, then BSD `date -ju -f` (forcing UTC to match GNU), with a no-Z layout
# for older timestamps. Without the BSD fallbacks every gate would be skipped on
# macOS (BSD date rejects -d), silently disabling the whole sweep.
iso_to_epoch() {
    [ -n "$1" ] || { echo ""; return 0; }
    date -u -d "$1" +%s 2>/dev/null || \
        date -ju -f "%Y-%m-%dT%H:%M:%SZ" "$1" +%s 2>/dev/null || \
        date -ju -f "%Y-%m-%dT%H:%M:%S" "$1" +%s 2>/dev/null || \
        echo ""
}

THRESHOLD_S="$(duration_to_seconds "$THRESHOLD")"
RENUDGE_INTERVAL_S="$(duration_to_seconds "$RENUDGE_INTERVAL")"
NOW_EPOCH="$(date -u +%s)"
NOW_ISO="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

# Build the list of scopes to sweep: HQ (empty scope, bare pc bd) plus every
# non-HQ rig. `pc bd gate list` without --rig is HQ-scoped from the city cwd,
# so per-rig gates are invisible to a bare query — walk each rig explicitly.
# The HQ entry is excluded (pc rig list reports the city root as an hq=true
# pseudo-rig that `pc --rig <cityName>` cannot resolve), matching orphan-sweep.
SCOPES_FILE="$(mktemp "$PACK_STATE_DIR/.renudge-scopes.XXXXXX")"
trap 'rm -f "$SCOPES_FILE"' EXIT
printf '\n' > "$SCOPES_FILE" # HQ scope: an empty line
RIGS_JSON="$(pc rig list --json 2>/dev/null || true)"
if [ -n "$RIGS_JSON" ]; then
    printf '%s' "$RIGS_JSON" \
        | jq -r '(.rigs // [])[] | select(.hq != true) | select((.beads // "") != "city") | .name' 2>/dev/null \
        >> "$SCOPES_FILE" || true
fi

# Load dedup state (object mapping "<gate-id>" -> ISO timestamp of last
# re-nudge). A missing or corrupt file resets to an empty object.
STATE="$(cat "$STATE_FILE" 2>/dev/null || true)"
echo "$STATE" | jq -e 'type == "object"' >/dev/null 2>&1 || STATE='{}'
READY="$(cat "$READY_FILE" 2>/dev/null || true)"
echo "$READY" | jq -e 'type == "object"' >/dev/null 2>&1 || READY='{}'

# Atomic write of $STATE to disk: temp file in the same dir, then rename.
# Called after EVERY successful send (not just once at exit) so a process
# death mid-sweep loses at most the gate in flight, never the whole ledger.
write_state() {
    __write_state_tmp="$(mktemp "$PACK_STATE_DIR/.renudge-stale-human-gates-state.XXXXXX")"
    printf '%s\n' "$STATE" > "$__write_state_tmp"
    mv -f "$__write_state_tmp" "$STATE_FILE"
    __write_ready_tmp="$(mktemp "$PACK_STATE_DIR/.renudge-stale-human-gates-ready.XXXXXX")"
    printf '%s\n' "$READY" > "$__write_ready_tmp"
    mv -f "$__write_ready_tmp" "$READY_FILE"
}

RENUDGED=0
FAILED=0
while IFS= read -r scope; do
    RIG_ARG1=""
    RIG_ARG2=""
    if [ -n "$scope" ]; then
        RIG_ARG1="--rig"
        RIG_ARG2="$scope"
    fi

    # List OPEN gates in this scope (open-only by default). --limit 0 =
    # unlimited so a busy rig past the default 50 is not silently truncated.
    # Best-effort: a read failure (API down, unreachable rig) must not crash
    # the controller's order loop — skip this scope and continue.
    GATES_JSON="$(pc bd gate list ${RIG_ARG1:+"$RIG_ARG1" "$RIG_ARG2"} --limit 0 --json 2>/dev/null)" || continue
    [ -n "$GATES_JSON" ] && [ "$GATES_JSON" != "null" ] || continue

    # Keep only human gates, emit "<id>\t<created_at>". Non-human gates (timer,
    # gh, bead, and the legacy await_type=null workflow gates) are dropped here.
    HUMAN_GATES="$(printf '%s' "$GATES_JSON" \
        | jq -r '(if type == "array" then . else [.] end)[]
                 | select(.await_type == "human" and .status == "open")
                 | "\(.id)\t\(.created_at // "")"' 2>/dev/null)" || HUMAN_GATES=""
    [ -n "$HUMAN_GATES" ] || continue

    while IFS="$(printf '\t')" read -r gate_id created_at; do
        [ -n "$gate_id" ] || continue

        [ -n "$created_at" ] || continue

        # Cadence gate: skip if reminded within the interval (cheap, before the
        # re-fetch).
        last_iso="$(echo "$STATE" | jq -r --arg k "$gate_id" '.[$k] // ""' 2>/dev/null)"
        if [ -n "$last_iso" ]; then
            last_epoch="$(iso_to_epoch "$last_iso")"
            if [ -n "$last_epoch" ] && [ $(( NOW_EPOCH - last_epoch )) -lt "$RENUDGE_INTERVAL_S" ]; then
                READY="$(echo "$READY" | jq --arg k "$gate_id" --arg now "$NOW_ISO" \
                    'if has($k) then .[$k].seen = $now else . end')"
                continue
            fi
        fi

        # Re-fetch via `pc bd show` (hg_show): the list projection omits
        # assignee/metadata/dependencies,
        # and re-reading closes the tiny window where the gate resolved since
        # the list. Confirm it is still an open human gate before sending.
        GATE_JSON="$(hg_show "$gate_id")"
        [ -n "$GATE_JSON" ] && [ "$GATE_JSON" != "null" ] || continue
        AWAIT_TYPE="$(printf '%s' "$GATE_JSON" | jq -r '.await_type // ""' 2>/dev/null)"
        STATUS="$(printf '%s' "$GATE_JSON" | jq -r '.status // ""' 2>/dev/null)"
        [ "$AWAIT_TYPE" = "human" ] || continue
        [ "$STATUS" = "open" ] || continue

        # Not the human's turn yet: an earlier step it waits on is still open.
        # Remember that we saw it waiting, so the moment it frees up gets one
        # "your turn" notice, and do not remind.
        WAITING="$(hg_gate_waiting_on "$GATE_JSON")"
        if [ -n "$WAITING" ]; then
            READY="$(echo "$READY" | jq --arg k "$gate_id" --arg now "$NOW_ISO" \
                '.[$k] = {blocked: $now, seen: $now}')"
            continue
        fi

        # The human's turn. Work out since when.
        ENTRY="$(echo "$READY" | jq -c --arg k "$gate_id" '.[$k] // {}' 2>/dev/null)"
        SINCE="$(printf '%s' "$ENTRY" | jq -r '.since // ""' 2>/dev/null)"
        WAS_BLOCKED="$(printf '%s' "$ENTRY" | jq -r '.blocked // ""' 2>/dev/null)"
        FIRST_TURN=0
        if [ -z "$SINCE" ]; then
            SINCE="$NOW_ISO"
            # Seen waiting before and never reminded: it just became the human's
            # turn, and the creation notify skipped it (it was not their turn
            # then), so tell them now instead of waiting a threshold.
            [ -n "$WAS_BLOCKED" ] && [ -z "$last_iso" ] && FIRST_TURN=1
        fi
        READY="$(echo "$READY" | jq --arg k "$gate_id" --arg since "$SINCE" --arg now "$NOW_ISO" \
            '.[$k] = {since: $since, seen: $now}')"
        since_epoch="$(iso_to_epoch "$SINCE")"
        [ -n "$since_epoch" ] || since_epoch="$NOW_EPOCH"
        turn_age=$(( NOW_EPOCH - since_epoch ))
        if [ "$FIRST_TURN" -eq 0 ] && [ "$turn_age" -lt "$THRESHOLD_S" ]; then
            continue
        fi

        # Addressee: assignee -> pc.deferred_assignee -> escalation recipient.
        # Both null and empty-string count as "unset" (a stripped assignee can
        # land as "" rather than null).
        ADDRESSEE="$(printf '%s' "$GATE_JSON" | jq -r \
            '[.assignee, .metadata."pc.deferred_assignee"]
             | map(select(. != null and . != "")) | (.[0] // "")' 2>/dev/null)"
        [ -n "$ADDRESSEE" ] || ADDRESSEE="$ESCALATION_RECIPIENT"

        BODY_DETAIL="$(hg_gate_mail_body "$GATE_JSON" "$gate_id" "$ADDRESSEE")"
        LABEL="$(hg_gate_label "$GATE_JSON")"
        TAIL="$(hg_gate_subject_tail "$GATE_JSON" "$gate_id")"
        turn_h=$(( turn_age / 3600 ))
        turn_m=$(( (turn_age % 3600) / 60 ))
        if [ "$FIRST_TURN" -eq 1 ]; then
            SUBJECT="승인할 차례: ${LABEL}${TAIL}"
            BODY="앞 단계가 끝나 이제 승인할 차례입니다.
$BODY_DETAIL"
        else
            if [ "$turn_h" -ge 1 ]; then turn_label="${turn_h}시간"; else turn_label="${turn_m}분"; fi
            SUBJECT="승인 대기 ${turn_label}: ${LABEL}${TAIL}"
            BODY="승인할 차례가 된 지 ${turn_h}시간 ${turn_m}분 지났습니다.
$BODY_DETAIL"
        fi

        # One current mail per gate: archive the earlier notices of this gate
        # (creation notice, older reminders, the old English ones) first.
        hg_archive_gate_mail "$ADDRESSEE" "$gate_id"

        # Loud-fail: record the reminder only on a delivered send, so an
        # undeliverable one surfaces and retries next sweep.
        # shellcheck disable=SC2086 # MAIL_FROM_ARGS is a controlled empty-or-flag string
        if pc mail send "$ADDRESSEE" -s "$SUBJECT" -m "$BODY" --notify $MAIL_FROM_ARGS >/dev/null 2>&1; then
            STATE="$(echo "$STATE" | jq --arg k "$gate_id" --arg now "$NOW_ISO" '.[$k] = $now')"
            write_state
            RENUDGED=$((RENUDGED + 1))
        else
            echo "renudge-stale-human-gates: FAILED to re-notify addressee '$ADDRESSEE' of stale human gate $gate_id (will retry next sweep)" >&2
            FAILED=$((FAILED + 1))
        fi
    done <<INNER
$HUMAN_GATES
INNER
done < "$SCOPES_FILE"

# Prune entries older than RETENTION so the state file stays bounded.
RETENTION_S="$(duration_to_seconds "$RETENTION")"
STATE="$(echo "$STATE" | jq --argjson keep "$RETENTION_S" \
    'with_entries(select((now - (.value | fromdateiso8601)) <= $keep))')" || true
READY="$(echo "$READY" | jq --argjson keep "$RETENTION_S" \
    'with_entries(select((now - ((.value.seen // "1970-01-01T00:00:00Z") | fromdateiso8601)) <= $keep))')" || true

write_state

if [ "$RENUDGED" -gt 0 ]; then
    echo "renudge-stale-human-gates: re-notified $RENUDGED stale human gate addressee(s)"
fi

# Loud-fail: state has been written (successful re-nudges are deduped), so a
# non-zero exit now surfaces the per-gate failure lines above to the controller
# log without losing the recorded successes. exit 0 would swallow them (#4543).
if [ "$FAILED" -gt 0 ]; then
    echo "renudge-stale-human-gates: $FAILED stale human gate addressee(s) failed to re-notify (see above; will retry next sweep)" >&2
    exit 1
fi
