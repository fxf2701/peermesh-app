#!/bin/sh
set -eu
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)"
case "$#:${1:-}" in
  0:) ;;
  1:--help|1:-h) echo 'Usage: ./stop.sh (stops all production profiles; preserves volumes)'; exit 0;;
  2:--profiles) case "$2" in backup|metrics|backup,metrics|metrics,backup) ;; *) echo 'Invalid profile list' >&2; exit 1;; esac;;
  *) echo 'Unsupported option; production stop never removes database volumes' >&2; exit 1;;
esac
[ -f "$ROOT/.env" ] && [ -f "$ROOT/.peermesh-relay-root" ] || { echo 'Use an initialized standalone Relay installation' >&2; exit 1; }
# Always stop optional services too; do not remove volumes or unrelated containers.
exec docker compose --project-directory "$ROOT" -f "$ROOT/docker-compose.yml" --env-file "$ROOT/.env" --profile backup --profile metrics down
