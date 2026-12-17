#!/usr/bin/env bash
# spawn-storm-detect — find beads stuck in a recovery loop.
#
# Scans recent bead.updated events for the "reset to pool" signature
# (status=open, assignee cleared). Counts resets per bead. When any
# bead exceeds the threshold, escalates via mail to the configured
# escalation target ($PC_ESCALATION_TARGET, default: the reserved "human"
# alias, which every city resolves).
#
# State file tracks cumulative reset counts across runs. Closed beads
# are pruned from the ledger automatically.
#
# Runs as an exec order (no LLM, no agent, no wisp).
set -euo pipefail

# Trace bd invocations to $PC_BD_TRACE when set (no-op otherwise).
__SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
. "$__SCRIPT_DIR/_bd_trace.sh" "spawn-storm-detect"

# Automatic runs (controller-executed orders, no agent session) send as the
# reserved "controller" identity so the inbox shows who sent it (대시보드:
# 「도시 자동 점검」) instead of the default "human". Inside an agent session
# pc's default sender (that session) is kept.
if [ -z "${PC_SESSION_ID:-}${PC_ALIAS:-}${PC_AGENT:-}" ]; then
    MAIL_FROM_ARGS="--from controller"
else
    MAIL_FROM_ARGS=""
fi


CITY="${PC_CITY:-.}"
PACK_STATE_DIR="${PC_PACK_STATE_DIR:-${PC_CITY_RUNTIME_DIR:-$CITY/.pc/runtime}/packs/core}"
LEDGER="$PACK_STATE_DIR/spawn-storm-counts.json"
THRESHOLD="${SPAWN_STORM_THRESHOLD:-2}"
# Where storm alerts go. Cities that staff a coordinator role (e.g. the gastown
# pack's mayor) can point this at it; "human" is the reserved recipient alias
# that resolves in every city, including core-only ones.
ESCALATION_TARGET="${PC_ESCALATION_TARGET:-human}"
# Count of undeliverable alerts. Load-bearing for the exit code below.
FAILED=0

if [ ! -e "$LEDGER" ] && [ -e "$CITY/.pc/spawn-storm-counts.json" ]; then
    LEDGER="$CITY/.pc/spawn-storm-counts.json"
fi
mkdir -p "$(dirname "$LEDGER")"

# Initialize ledger if missing.
if [ ! -f "$LEDGER" ]; then
    echo '{}' > "$LEDGER"
fi

# Step 1: Find beads that were recently reset to pool.
# Look for open beads that have been updated (recovery resets them to open + unassigned).
OPEN_BEADS=$(pc bd list --status=open --assignee="" --json --limit=0 2>/dev/null) || exit 0
if [ -z "$OPEN_BEADS" ] || [ "$OPEN_BEADS" = "[]" ]; then
    exit 0
fi

# Step 2: Load current ledger.
COUNTS=$(cat "$LEDGER")

# Step 3: For each open unassigned bead, check if it has rejection metadata
# (indicates it was returned for rework or recovered by a work-health patrol).
STORMS=0
RESET_IDS=$(echo "$OPEN_BEADS" | jq -r '.[] | select(.metadata.rejection_reason != null or .metadata.recovered != null) | .id' 2>/dev/null)
while IFS= read -r bead_id; do
    [ -z "$bead_id" ] && continue

    # Increment count for this bead.
    PREV=$(echo "$COUNTS" | jq -r --arg id "$bead_id" '.[$id] // 0')
    NEW=$((PREV + 1))
    COUNTS=$(echo "$COUNTS" | jq --arg id "$bead_id" --argjson n "$NEW" '.[$id] = $n')

    # Edge-triggered (-eq, not -ge): mail once when the count CROSSES the
    # threshold, not on every 5m sweep for as long as the storm persists.
    # A new storm on the same bead re-alerts because the ledger prunes the
    # count once the bead closes. --dedup guards the repeat-crossing case
    # (ledger reset while the previous mail is still live in the inbox).
    if [ "$NEW" -eq "$THRESHOLD" ]; then
        TITLE_JSON=$(pc bd show "$bead_id" --json 2>/dev/null || true)
        TITLE=$(echo "$TITLE_JSON" | jq -r 'if type == "array" then (.[0].title // "unknown") else "unknown" end' 2>/dev/null || echo "unknown")
        # shellcheck disable=SC2086 # MAIL_FROM_ARGS is a controlled empty-or-flag string
        if ! pc mail send "$ESCALATION_TARGET" $MAIL_FROM_ARGS \
            -s "[세션 폭주] 카드 $bead_id 대기열 복귀 ${NEW}번" \
            -m "카드가 대기열(pool)로 ${NEW}번 되돌아갔습니다 (기준: ${THRESHOLD}번): $bead_id ($TITLE)
이 작업을 맡은 polecat 세션이 반복해서 죽고 있을 가능성이 큽니다.

권장 조치:
- 카드 확인: pc bd show $bead_id --json
- 반려 기록 확인: metadata.rejection_reason
- 카드를 격리하거나 근본 원인을 조사하세요." \
            --dedup "spawn-storm:$bead_id" \
            2>/dev/null; then
            # Do not swallow an undeliverable alert — a vanished storm alert
            # is invisible. Surfacing it requires a non-zero exit (see below),
            # so record the failure and keep sweeping the remaining beads.
            echo "spawn-storm-detect: could not mail escalation target '$ESCALATION_TARGET' about $bead_id" >&2
            FAILED=$((FAILED + 1))
            # Roll this bead's count back so the next sweep crosses the
            # threshold again. The ledger is saved either way, and with an edge
            # trigger a count left AT the threshold never equals it again, so a
            # transient mail failure would lose the alert outright. --dedup
            # covers the other half: if the mail did land and only the report
            # failed, the retry is suppressed instead of duplicated.
            COUNTS=$(echo "$COUNTS" | jq --arg id "$bead_id" --argjson n "$PREV" '.[$id] = $n')
        fi
        STORMS=$((STORMS + 1))
    fi
done <<< "$RESET_IDS"

# Step 4: Prune closed beads from ledger.
# Only check beads actually tracked in the ledger (avoids expensive full scan
# of all closed beads via pc bd list --status=closed --limit=0).
TRACKED_IDS=$(echo "$COUNTS" | jq -r 'keys[]' 2>/dev/null) || true
while IFS= read -r tid; do
    [ -z "$tid" ] && continue
    # stdout only: pc writes diagnostics to stderr (scope disclosure, doctor
    # warnings), and merging them into the JSON makes every jq parse fail and
    # every bead read as "unknown", so nothing is ever pruned. The error path
    # re-reads with stderr merged, since that is where the not-found text is.
    if BEAD_OUTPUT=$(pc bd show "$tid" --json 2>/dev/null); then
        BEAD_STATUS=$(echo "$BEAD_OUTPUT" | jq -r 'if type == "array" then (.[0].status // "deleted") elif type == "object" and ((.error // "") | test("not found|no issue found"; "i")) then "deleted" else "unknown" end' 2>/dev/null || echo "unknown")
    elif BEAD_OUTPUT=$(pc bd show "$tid" --json 2>&1 || true); echo "$BEAD_OUTPUT" | grep -qiE 'not found|no issue found'; then
        BEAD_STATUS="deleted"
    else
        BEAD_STATUS="unknown"
    fi
    if [ "$BEAD_STATUS" = "closed" ] || [ "$BEAD_STATUS" = "deleted" ]; then
        COUNTS=$(echo "$COUNTS" | jq --arg id "$tid" 'del(.[$id])' 2>/dev/null) || true
    fi
done <<< "$TRACKED_IDS"

# Step 5: Save updated ledger.
echo "$COUNTS" > "$LEDGER"

if [ "$STORMS" -gt 0 ]; then
    echo "spawn-storm-detect: found $STORMS beads exceeding reset threshold"
fi

# Loud-fail: the ledger has been written above, so a non-zero exit now surfaces
# the per-bead failure lines to the controller log without losing the recorded
# counts. The controller captures an exec order's combined output but logs it
# only on a non-zero exit (order_dispatch.go), so exit 0 would swallow them
# (honki12345/plasma-city#4543).
if [ "$FAILED" -gt 0 ]; then
    echo "spawn-storm-detect: $FAILED storm alert(s) could not be delivered to '$ESCALATION_TARGET' (see above)" >&2
    exit 1
fi
