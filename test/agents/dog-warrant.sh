#!/bin/bash
# Bash agent: dog warrant executor.
# Simulates the dog role in shutdown dance: checks assigned work,
# reads warrant metadata, checks target agent health,
# closes the warrant after interrogation.
#
# Required env vars (set by pc start):
#   PC_AGENT — this agent's name
#   PC_CITY  — path to the city directory
#   PATH     — must include pc and bd binaries

set -euo pipefail
cd "$PC_CITY"
ASSIGNEE="${PC_SESSION_NAME:-$PC_AGENT}"

while true; do
    hooked=$(bd ready --assignee="$ASSIGNEE" 2>/dev/null || true)
    if echo "$hooked" | grep -q "^gc-"; then
        warrant_id=$(echo "$hooked" | grep "^gc-" | head -1 | awk '{print $1}')

        details=$(bd show "$warrant_id" 2>/dev/null || true)
        _="${details}"

        bd close "$warrant_id" 2>/dev/null || true

        exit 0
    fi

    sleep 0.2
done
