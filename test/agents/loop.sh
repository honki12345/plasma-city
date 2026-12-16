#!/bin/bash
# Bash agent: loop worker.
# Implements the same flow as prompts/loop.md using pc CLI commands.
# Continuously drains the backlog: check claim → claim from ready → close → repeat.
#
# Required env vars (set by pc start):
#   PC_AGENT — this agent's name
#   PC_CITY  — path to the city directory
#   PATH     — must include pc binary

set -euo pipefail
cd "$PC_CITY"
ASSIGNEE="${PC_SESSION_NAME:-$PC_AGENT}"

while true; do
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
    sleep 0.5
done
