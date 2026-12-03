#!/bin/sh
set -eu
umask 077
cd "${BACKUP_DIR:-/backup}"
case "${1:-}" in once|loop) ;; *) echo 'Expected once or loop' >&2; exit 1;; esac
backup() {
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  pending=$(mktemp -d .pending.XXXXXXXX)
  trap 'rm -rf -- "$pending"' EXIT
  name="relay_${stamp}_${pending#.pending.}.dump"
  pg_dump -Fc "$DATABASE_URL" > "$pending/$name"
  (cd "$pending" && sha256sum "$name" > "$name.sha256")
  mv -- "$pending/$name.sha256" "$name.sha256"
  mv -- "$pending/$name" "$name"
  touch last_backup.ok
  rm -rf -- "$pending"
  trap - EXIT
  printf '[BACKUP PASS] %s\n' "$name"
}
while :; do
  backup
  [ "$1" = loop ] || break
  case "${BACKUP_RETENTION_DAYS:-14}" in ''|*[!0-9]*) echo 'Invalid retention days' >&2; exit 1;; esac
  find . -maxdepth 1 -type f \( -name 'relay_*.dump' -o -name 'relay_*.dump.sha256' \) -mtime "+${BACKUP_RETENTION_DAYS:-14}" -delete
  sleep "${BACKUP_INTERVAL_SECONDS:-86400}"
done
