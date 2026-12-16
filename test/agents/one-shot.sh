#!/bin/bash
# Bash agent: one-shot worker.
# Implements the same flow as prompts/one-shot.md using pc CLI commands.
# Polls hook until work appears, processes one bead, then exits.
#
# Required env vars (set by pc start):
#   PC_AGENT — this agent's name
#   PC_CITY  — path to the city directory
#   PATH     — must include pc binary

set -euo pipefail
cd "$PC_CITY"
ASSIGNEE="${PC_SESSION_NAME:-$PC_AGENT}"

while true; do
    ready=$(bd ready --assignee="$ASSIGNEE" 2>/dev/null || true)

    if echo "$ready" | grep -q "^gc-"; then
        id=$(echo "$ready" | grep "^gc-" | head -1 | awk '{print $1}')
        bd close "$id"
        exit 0
    fi

    sleep 0.5
done
