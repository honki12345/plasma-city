#!/bin/bash
# Bash agent: loop worker with drain awareness.
# Like loop.sh but checks pc runtime drain-check before each iteration.
# If drain-check returns 0 (draining), sends drain-ack and exits cleanly.
#
# Required env vars (set by pc start):
#   PC_AGENT — this agent's name
#   PC_CITY  — path to the city directory
#   PATH     — must include pc binary

set -euo pipefail
cd "$PC_CITY"
ASSIGNEE="${PC_SESSION_NAME:-$PC_AGENT}"

while true; do
    # Check if we're being drained
    if pc runtime drain-check 2>/dev/null; then
        pc runtime drain-ack 2>/dev/null || true
        exit 0
    fi

    hooked=$(bd ready --assignee="$ASSIGNEE" 2>/dev/null || true)
    if echo "$hooked" | grep -q "^gc-"; then
        id=$(echo "$hooked" | grep "^gc-" | head -1 | awk '{print $1}')
        bd close "$id"
        continue
    fi

    ready=$(bd ready 2>/dev/null || true)
    if echo "$ready" | grep -q "^gc-"; then
        id=$(echo "$ready" | grep "^gc-" | head -1 | awk '{print $1}')
        bd update "$id" --assignee="$ASSIGNEE" 2>/dev/null || true
        continue
    fi

    sleep 0.2
done
