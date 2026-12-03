#!/bin/sh
set -eu
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)"
if [ -f "$ROOT/.peermesh-relay-root" ] || [ -f "$ROOT/shared/admin-credential-tools.js" ]; then
  [ "$#" = 0 ] || { echo 'Usage: reset-admin-password.sh (production credential path is fixed)' >&2; exit 1; }
  exec "$ROOT/tools/production-node.sh" reset
fi
# Retain the legacy development-only invocation.
exec node "$ROOT/scripts/set-admin-password.js" "$@"
