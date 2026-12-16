#!/bin/sh
# pc dolt status — Report whether the Dolt server is available.
#
# Prints a one-line human-readable status and exits 0 when the server is
# reachable, 1 otherwise. For a configured external Dolt endpoint (non-local
# PC_DOLT_HOST) the message names the remote endpoint rather than a managed
# local process, so operators are not told a reachable remote server is "not
# running" (su-deol8). The dolt-health order uses the structured
# `pc dolt health --json | pc dolt health-check` diagnostics.
#
# Environment: PC_CITY_PATH, PC_DOLT_HOST, PC_DOLT_PORT
set -e

: "${PC_CITY_PATH:?PC_CITY_PATH must be set}"
PACK_DIR="${PC_PACK_DIR:-$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)}"
. "$PACK_DIR/assets/scripts/runtime.sh"

if [ ! -x "$PC_BEADS_BD_SCRIPT" ]; then
  echo "pc dolt status: pc-beads-bd not found" >&2
  exit 1
fi

host="${PC_DOLT_HOST:-127.0.0.1}"

# probe exits 0 if the server is reachable, non-zero otherwise. Capture the
# result via `if` so `set -e` does not abort before we print status text.
if PC_CITY_PATH="$PC_CITY_PATH" "$PC_BEADS_BD_SCRIPT" probe >/dev/null 2>&1; then
  if is_local_dolt_host "$host"; then
    echo "Dolt server: running (managed, 127.0.0.1:$PC_DOLT_PORT)"
  else
    echo "Dolt server: reachable (external endpoint $host:$PC_DOLT_PORT)"
  fi
  exit 0
fi

if is_local_dolt_host "$host"; then
  echo "Dolt server: not running (managed, 127.0.0.1:$PC_DOLT_PORT)"
else
  echo "Dolt server: unreachable (external endpoint $host:$PC_DOLT_PORT)"
fi
exit 1
