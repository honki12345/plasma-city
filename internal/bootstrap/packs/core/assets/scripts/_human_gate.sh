#!/usr/bin/env bash
# _human_gate.sh — helpers shared by the human-gate notify orders
# (notify-on-human-gate-creation, renudge-stale-human-gates). Sourced, not run.
#
# A formula often creates its human gate ([steps.gate]) up front, long before
# the steps it waits on finish. Mailing "awaits you" for such a gate misleads
# the human: it is not their turn yet. These helpers tell whether a gate is
# really the human's turn, and gather what the human needs to decide (the
# request card, its PR link, a dashboard link with the approve button).
#
# Callers set RIG_ARG1/RIG_ARG2 (empty, or "--rig" "<rig>") before calling.

# Dependency types that hold a bead back (the ready-queue rule). parent-child,
# tracks, related, discovered-from never block.
HG_BLOCKING_DEP_TYPES='["blocks","conditional-blocks","waits-for"]'

# hg_show <id> — the bead as one JSON object, or empty.
hg_show() {
    [ -n "${1:-}" ] || return 0
    pc bd show "$1" ${RIG_ARG1:+"$RIG_ARG1" "$RIG_ARG2"} --json 2>/dev/null \
        | jq -c 'if type == "array" then .[0] else . end' 2>/dev/null || true
}

# hg_gate_waiting_on <gate-json> — prints the ids of the open beads the gate
# still waits on (one per line); prints nothing when it is the human's turn.
# Trusts the store's is_blocked projection when it says "not blocked"; otherwise
# checks each blocking dependency's status itself.
hg_gate_waiting_on() {
    _hg_json="$1"
    _hg_blocked="$(printf '%s' "$_hg_json" | jq -r '.is_blocked // "unknown"' 2>/dev/null)"
    [ "$_hg_blocked" = "false" ] && return 0
    _hg_deps="$(printf '%s' "$_hg_json" | jq -r --argjson types "$HG_BLOCKING_DEP_TYPES" '
        (.id) as $self
        | (.dependencies // [])[]
        | select((.type // .dependency_type // "blocks") as $t | $types | index($t))
        | (.depends_on_id // .id // empty)
        | select(. != $self)' 2>/dev/null)"
    [ -n "$_hg_deps" ] || return 0
    for _hg_dep in $_hg_deps; do
        _hg_status="$(hg_show "$_hg_dep" | jq -r '.status // ""' 2>/dev/null)"
        case "$_hg_status" in
            closed|tombstone|"") ;;
            *) printf '%s\n' "$_hg_dep" ;;
        esac
    done
}

# hg_request_card <gate-json> — sets HG_REQUEST_ID, HG_REQUEST_TITLE and
# HG_PR_URL from the workflow the gate belongs to: gate -> pc.root_bead_id ->
# root's pc.input_convoy_id -> the convoy's tracked bead (the card a person
# filed). Falls back to the root itself. Any field may stay empty.
hg_request_card() {
    HG_REQUEST_ID=""
    HG_REQUEST_TITLE=""
    HG_PR_URL=""
    _hg_gate="$1"
    _hg_root_id="$(printf '%s' "$_hg_gate" | jq -r '.metadata."pc.root_bead_id" // ""' 2>/dev/null)"
    _hg_root=""
    [ -n "$_hg_root_id" ] && _hg_root="$(hg_show "$_hg_root_id")"
    _hg_req=""
    if [ -n "$_hg_root" ]; then
        _hg_convoy_id="$(printf '%s' "$_hg_root" | jq -r '.metadata."pc.input_convoy_id" // ""' 2>/dev/null)"
        if [ -n "$_hg_convoy_id" ]; then
            _hg_convoy="$(hg_show "$_hg_convoy_id")"
            _hg_req_id="$(printf '%s' "$_hg_convoy" | jq -r '
                [(.dependencies // [])[] | select((.type // .dependency_type // "") == "tracks")
                 | (.depends_on_id // .id // empty)][0] // ""' 2>/dev/null)"
            [ -n "$_hg_req_id" ] && _hg_req="$(hg_show "$_hg_req_id")"
        fi
        [ -n "$_hg_req" ] || _hg_req="$_hg_root"
    fi
    if [ -n "$_hg_req" ]; then
        HG_REQUEST_ID="$(printf '%s' "$_hg_req" | jq -r '.id // ""' 2>/dev/null)"
        HG_REQUEST_TITLE="$(printf '%s' "$_hg_req" | jq -r '.title // ""' 2>/dev/null)"
    fi
    # The PR link: external_ref on the request card, the root or the gate, else
    # the first GitHub pull URL anywhere in them.
    for _hg_src in "$_hg_req" "$_hg_root" "$_hg_gate"; do
        [ -n "$_hg_src" ] || continue
        _hg_ref="$(printf '%s' "$_hg_src" | jq -r '.external_ref // ""' 2>/dev/null)"
        case "$_hg_ref" in
            http*) HG_PR_URL="$_hg_ref"; break ;;
        esac
        _hg_ref="$(printf '%s' "$_hg_src" | grep -oE 'https://github\.com/[^"[:space:]]+/pull/[0-9]+' | head -1 || true)"
        if [ -n "$_hg_ref" ]; then HG_PR_URL="$_hg_ref"; break; fi
    done
}

# hg_gate_label <gate-json> — what the human approves: the gate title without
# the legacy "Gate: human " prefix.
hg_gate_label() {
    printf '%s' "$1" | jq -r '(.title // "") | sub("^Gate: *human *"; "") | if . == "" then "승인" else . end' 2>/dev/null
}

# hg_dashboard_link <bead-id> — the dashboard page that opens the bead (with
# its 승인 / 수정 요청 buttons), or empty when the supervisor URL is unknown.
# Cached per run in HG_DASHBOARD_BASE.
hg_dashboard_link() {
    if [ -z "${HG_DASHBOARD_BASE+x}" ]; then
        HG_DASHBOARD_BASE=""
        _hg_url="$(timeout 10 pc dashboard serve 2>/dev/null | grep -oE 'https?://[^[:space:]]+' | tail -1 || true)"
        _hg_url="${_hg_url%/}"
        if [ -n "$_hg_url" ]; then
            _hg_city_path="$(cd "${PC_CITY:-.}" 2>/dev/null && pwd -P || true)"
            _hg_city_name="$(timeout 10 curl -fsS "$_hg_url/v0/cities" 2>/dev/null \
                | jq -r --arg p "$_hg_city_path" '(.items // [])[] | select(.path == $p) | .name' 2>/dev/null | head -1 || true)"
            [ -n "$_hg_city_name" ] && HG_DASHBOARD_BASE="$_hg_url/city/$_hg_city_name"
        fi
    fi
    [ -n "$HG_DASHBOARD_BASE" ] && [ -n "${1:-}" ] && printf '%s/beads?bead=%s' "$HG_DASHBOARD_BASE" "$1"
    return 0
}

# hg_gate_mail_body <gate-json> <gate-id> <addressee> — the human-readable mail
# body: what to approve, for which request, the PR, and how to approve. The
# `pc bd gate resolve` command only goes to agent recipients (a human approves
# from the dashboard).
hg_gate_mail_body() {
    _hg_gate="$1"; _hg_id="$2"; _hg_to="$3"
    hg_request_card "$_hg_gate"
    _hg_label="$(hg_gate_label "$_hg_gate")"
    _hg_desc="$(printf '%s' "$_hg_gate" | jq -r '.description // ""' 2>/dev/null)"
    _hg_link="$(hg_dashboard_link "$_hg_id")"
    printf '승인할 일: %s\n' "$_hg_label"
    if [ -n "$HG_REQUEST_ID" ]; then
        printf '요청 카드: %s %s\n' "$HG_REQUEST_ID" "$HG_REQUEST_TITLE"
    fi
    [ -n "$HG_PR_URL" ] && printf 'PR: %s\n' "$HG_PR_URL"
    [ -n "$_hg_desc" ] && printf '\n%s\n' "$_hg_desc"
    printf '\n'
    if [ -n "$_hg_link" ]; then
        printf '승인하는 법: 대시보드에서 이 관문을 열고 「승인」 또는 「수정 요청」을 누르세요.\n%s\n' "$_hg_link"
    else
        printf '승인하는 법: 대시보드 카드 탭의 「훈기님 차례」에서 이 관문(%s)을 열고 「승인」 또는 「수정 요청」을 누르세요.\n' "$_hg_id"
    fi
    case "$_hg_to" in
        human|"") ;;
        *) printf '\n(담당용 명령: pc bd gate resolve %s)\n' "$_hg_id" ;;
    esac
}

# hg_gate_subject_tail <gate-json> <gate-id> — " (카드 <id> · <title> · 관문
# <gate>)" so every mail about one gate carries its id for supersede archiving.
hg_gate_subject_tail() {
    hg_request_card "$1"
    set -- "$2"
    if [ -n "$HG_REQUEST_ID" ]; then
        _hg_t="$HG_REQUEST_TITLE"
        [ "${#_hg_t}" -gt 30 ] && _hg_t="${_hg_t:0:30}…"
        printf ' (카드 %s · %s · 관문 %s)' "$HG_REQUEST_ID" "$_hg_t" "$1"
    else
        printf ' (관문 %s)' "$1"
    fi
}

# hg_archive_gate_mail <addressee> <gate-id> — archive the earlier notices
# about this gate (any wording: creation, reminders, the old English ones) so
# the inbox keeps one current mail per gate. Best-effort.
hg_archive_gate_mail() {
    [ -n "${1:-}" ] && [ -n "${2:-}" ] || return 0
    pc mail archive --to "$1" --subject-contains "$2" --include-read --limit 20 >/dev/null 2>&1 || true
}
