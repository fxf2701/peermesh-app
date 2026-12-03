#!/bin/sh
set -eu
umask 077
cd "${BACKUP_DIR:-/backup}"
[ "$#" = 1 ] || { echo 'Specify a backup basename' >&2; exit 1; }
name="$1"
case "$name" in relay_*.dump) ;; *) echo 'Invalid backup basename' >&2; exit 1;; esac
case "$name" in *[!a-zA-Z0-9_.-]*) echo 'Invalid backup basename' >&2; exit 1;; esac
[ -f "$name" ] && [ ! -L "$name" ] && [ -f "$name.sha256" ] && [ ! -L "$name.sha256" ] || { echo 'Backup or checksum missing' >&2; exit 1; }
# Verify only the requested file (do not trust a path from the checksum file).
expected=$(awk 'NR==1 {print $1}' "$name.sha256")
actual=$(sha256sum "$name" | awk '{print $1}')
[ "$expected" = "$actual" ] || { echo 'Backup checksum mismatch' >&2; exit 1; }
export PGHOST=postgres PGPORT=5432 PGUSER=postgres PGPASSWORD="$POSTGRES_PASSWORD"
# Restore to a unique disposable database, never the live relay database.
random=$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')
db="relay_restore_${random}"
createdb --template=template0 "$db"
trap 'dropdb --if-exists "$db"' EXIT
pg_restore --exit-on-error -Fc -d "$db" "$name"
for table in schema_migrations events federation_cursors; do
  count=$(psql -X -v ON_ERROR_STOP=1 -d "$db" -Atc "SELECT count(*) FROM $table;")
  printf '[RESTORE] %s: %s\n' "$table" "$count"
done
dropdb "$db"
trap - EXIT
touch last_restore_drill.ok
echo '[RESTORE PASS] Disposable database restored and removed; live database unchanged'
