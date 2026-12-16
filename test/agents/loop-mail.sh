#!/bin/bash
# Bash agent: loop with mail check.
# Implements the same flow as prompts/loop-mail.md using pc CLI commands.
# Used in integration tests as a deterministic substitute for an AI agent.
#
# Required env vars (set by pc start):
#   PC_AGENT — this agent's name
#   PC_CITY  — path to the city directory
#   PATH     — must include pc binary

set -euo pipefail
cd "$PC_CITY"

while true; do
    # Step 1: Check inbox
    inbox=$(pc mail inbox "$PC_AGENT" 2>/dev/null || true)

    # Step 2: Process each unread message
    if echo "$inbox" | grep -q "^gc-"; then
        echo "$inbox" | grep "^gc-" | while read -r line; do
            id=$(echo "$line" | awk '{print $1}')

            # Read the message
            msg=$(pc mail read "$id" 2>/dev/null || true)
            from=$(echo "$msg" | grep "^From:" | awk '{print $2}')

            # Reply to sender
            if [ -n "$from" ]; then
                pc mail send "$from" "ack from $PC_AGENT" 2>/dev/null || true
            fi
        done
    fi

    sleep 0.5
done
