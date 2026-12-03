#!/bin/sh
set -eu
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)"
[ -f "$ROOT/.peermesh-relay-root" ] || { echo 'Use initialized standalone installation' >&2; exit 1; }
case "$#:${1:-}" in
  1:backup) shift; set -- /usr/local/bin/backup-production-container.sh once;;
  2:restore-drill) name="$2"; set -- /usr/local/bin/restore-drill-production-container.sh "$name";;
  *) echo 'Usage: ./tools/backup-production.sh backup | restore-drill BACKUP_BASENAME' >&2; exit 1;;
esac
exec docker compose --project-directory "$ROOT" -f "$ROOT/docker-compose.yml" --env-file "$ROOT/.env" --profile backup run --rm --no-deps -T --entrypoint /bin/sh relay_backup "$@"
