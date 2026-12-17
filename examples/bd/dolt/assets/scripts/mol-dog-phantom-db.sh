#!/usr/bin/env bash
# mol-dog-phantom-db — detect and escalate phantom Dolt database directories.
#
# Read-only scan of the data dir: surfaces any <db>/.dolt/ without a
# noms/manifest, plus any *.replaced-YYYYMMDDTHHMMSSZ leftover, via
# generic escalation mail. Operator decides remediation.
#
# Runs as an exec order (no LLM, no agent, no wisp).
set -euo pipefail

PACK_DIR="${PC_PACK_DIR:-$(CDPATH= cd -- "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
. "$PACK_DIR/assets/scripts/runtime.sh"
. "$PACK_DIR/assets/scripts/_notify.sh"

DATA_DIR="${PC_PHANTOM_DATA_DIR:-$DOLT_DATA_DIR}"

# --- Step 1: Scan for phantom database directories ---

if [ ! -d "$DATA_DIR" ]; then
    echo "phantom-db: data dir $DATA_DIR not found, skipping"
    exit 0
fi

SCANNED=0
UNSERVABLES=""
PHANTOMS=""
RETIRED_REPLACEMENTS=""
PHANTOM_COUNT=0
RETIRED_COUNT=0
UNSERVABLE_COUNT=0
VALID=0

for dir in "$DATA_DIR"/*/; do
    [ -d "$dir" ] || continue
    db_name=$(basename "$dir")
    if [ "$db_name" = ".quarantine" ]; then
        continue
    fi
    SCANNED=$((SCANNED + 1))
    is_unservable=0
    if [ -d "$dir/.dolt" ]; then
        if [ ! -f "$dir/.dolt/noms/manifest" ]; then
            PHANTOM_COUNT=$((PHANTOM_COUNT + 1))
            PHANTOMS="$PHANTOMS $db_name"
            is_unservable=1
        fi
        case "$db_name" in
            *.replaced-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]T[0-9][0-9][0-9][0-9][0-9][0-9]Z)
                RETIRED_COUNT=$((RETIRED_COUNT + 1))
                RETIRED_REPLACEMENTS="$RETIRED_REPLACEMENTS $db_name"
                is_unservable=1
                ;;
        esac
    fi
    if [ "$is_unservable" -eq 1 ]; then
        UNSERVABLES="$UNSERVABLES $db_name"
        UNSERVABLE_COUNT=$((UNSERVABLE_COUNT + 1))
    else
        VALID=$((VALID + 1))
    fi
done

if [ "$UNSERVABLE_COUNT" -eq 0 ]; then
    SUMMARY="phantom-db — scanned: $SCANNED, phantoms: 0, retired: 0, valid: $VALID"
    dolt_notify_done "$SUMMARY"
    echo "phantom-db: $SUMMARY"
    exit 0
fi

# --- Step 2: Escalate to operator ---

dolt_escalate \
    "[도움 요청·높음] 열 수 없는 Dolt 데이터베이스 발견" \
    "Dolt: $DATA_DIR 에서 열 수 없는 데이터베이스 폴더 ${UNSERVABLE_COUNT}개를 찾았습니다:$UNSERVABLES.

noms/manifest가 없는 유령 폴더: $PHANTOM_COUNT${PHANTOMS:- (없음)}
교체 후 남은 옛 폴더: $RETIRED_COUNT${RETIRED_REPLACEMENTS:- (없음)}

이 자동 작업은 읽기만 하며 데이터베이스 폴더를 옮기거나 지우지 않았습니다.
사람이 직접 정리해야 합니다. 유령 폴더를 손으로 지우기 전에 Dolt 서버를 멈추세요.
재시작 뒤에도 Dolt가 보여 주는 교체 후 옛 폴더는, 더 필요 없는지 확인한 뒤
다음으로 지우세요:

  dolt sql -q 'DROP DATABASE \`<db_name>\`;'

해당 데이터베이스를 다시 만들기 전에 근본 원인(dolt init 미완료, 교체 중단,
파일 시스템 직접 수정)을 조사하세요." \
    2>/dev/null || true

# --- Step 3: Report ---

SUMMARY="phantom-db — scanned: $SCANNED, phantoms: $PHANTOM_COUNT, retired: $RETIRED_COUNT, escalated: $UNSERVABLE_COUNT"
dolt_notify_done "$SUMMARY"
echo "phantom-db: $SUMMARY"
