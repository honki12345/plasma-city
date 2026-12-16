#!/bin/sh
# pc dolt start — Start the Dolt server if not already running.
#
# Delegates to the pc-beads-bd exec: provider's start operation.
# Operator command for explicit lifecycle recovery; the dolt-health order is
# diagnostic-only and does not restart the server automatically.
#
# Environment: PC_CITY_PATH
set -e

: "${PC_CITY_PATH:?PC_CITY_PATH must be set}"
PACK_DIR="${PC_PACK_DIR:-$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)}"
. "$PACK_DIR/assets/scripts/runtime.sh"

if [ ! -x "$PC_BEADS_BD_SCRIPT" ]; then
  echo "pc dolt start: pc-beads-bd not found" >&2
  exit 1
fi

# start exits 0 if started or already running, 2 if remote (no-op).
PC_CITY_PATH="$PC_CITY_PATH" "$PC_BEADS_BD_SCRIPT" start
