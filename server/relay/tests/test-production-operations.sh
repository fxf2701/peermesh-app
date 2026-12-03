#!/usr/bin/env bash
# Filesystem and command-routing regression. Does not contact Docker or PostgreSQL.
set -euo pipefail
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)"
[[ $(id -u) == 0 && $# == 1 ]] || { echo 'Usage: sudo test-production-operations.sh OPERATOR' >&2; exit 1; }
owner="$(id -u "$1"):$(id -g "$1")"
[[ ${owner%:*} != 0 ]]
T=$(mktemp -d); trap 'rm -rf -- "$T"' EXIT
"$ROOT/tools/package-standalone.sh" "$T/incoming"
"$ROOT/tools/package-standalone.sh" "$T/installed"
A="$T/incoming" B="$T/installed"
chmod 750 "$B"; chown "$owner" "$B"
printf 'peermesh-relay-v1 %s ready\n' "$owner" > "$B/.peermesh-relay-root"
chown "$owner" "$B/.peermesh-relay-root"; chmod 600 "$B/.peermesh-relay-root"
mkdir -p "$B"/{secrets/relay,data,backups,logs}
for f in .env secrets/relay/admin_auth.json data/audit.log backups/prior.dump logs/alerts.log config/config.json config/prometheus.yml config/admin_auth_2.json; do printf 'preserve %s\n' "$f" > "$B/$f"; done
printf 'old source\n' > "$B/src/config.js"
printf 'old SQL\n' > "$B/config/init.sql"
sha256sum "$B"/{.env,.peermesh-relay-root,secrets/relay/admin_auth.json,data/audit.log,backups/prior.dump,logs/alerts.log,config/config.json,config/prometheus.yml,config/admin_auth_2.json} > "$T/preserved"
"$A/tools/sync-release.sh" --check "$B"
grep -qx 'old source' "$B/src/config.js"
# A late manifest path symlink must reject the entire operation before copying.
rm "$B/tools/update-production.sh"; ln -s "$T/outside" "$B/tools/update-production.sh"
if "$A/tools/sync-release.sh" --apply "$B"; then echo 'Expected symlink rejection' >&2; exit 1; fi
grep -qx 'old source' "$B/src/config.js"
rm "$B/tools/update-production.sh"
"$A/tools/sync-release.sh" --apply "$B"
sha256sum -c "$T/preserved"
cmp "$A/src/config.js" "$B/src/config.js"; cmp "$A/config/init.sql" "$B/config/init.sql"
[[ -x "$B/tools/update-production.sh" ]]
echo '[PASS] Release update preserves runtime/config; source and SQL update; symlink rejected before copy'
mkdir "$T/bin"; export TRACE="$T/trace"; : > "$TRACE"
cat > "$T/bin/docker" <<'MOCK'
#!/bin/sh
printf '%s\n' "$*" >> "$TRACE"
MOCK
chmod +x "$T/bin/docker"
PATH="$T/bin:$PATH" "$B/stop.sh"
grep -q -- '--profile backup --profile metrics down$' "$TRACE"
if PATH="$T/bin:$PATH" "$B/stop.sh" --volumes; then exit 1; fi
if grep -q -- '--volumes' "$TRACE"; then exit 1; fi
echo '[PASS] Stop includes optional profiles; destructive flag rejected'
for cmd in pg_dump createdb pg_restore psql dropdb; do
cat > "$T/bin/$cmd" <<'MOCK'
#!/bin/sh
set -eu
cmd=${0##*/}
case "$cmd" in
 pg_dump) printf 'synthetic dump\n';;
 createdb) [ "$1" = --template=template0 ]; case "$2" in relay_restore_*) echo "create $2" >> "$TRACE";; *) exit 1;; esac;;
 pg_restore) [ "$1" = --exit-on-error ]; [ "$3" = -d ]; case "$4" in relay_restore_*) echo "restore $4" >> "$TRACE";; *) exit 1;; esac;;
 psql) case "$5" in relay_restore_*) printf '1\n';; *) exit 1;; esac;;
 dropdb) case "${2:-$1}" in relay_restore_*) echo "drop ${2:-$1}" >> "$TRACE";; *) exit 1;; esac;;
esac
MOCK
chmod +x "$T/bin/$cmd"
done
mkdir "$T/backup"; export BACKUP_DIR="$T/backup" DATABASE_URL=postgres://synthetic POSTGRES_PASSWORD=synthetic
PATH="$T/bin:$PATH" "$A/scripts/backup-production-container.sh" once
name=$(basename "$(find "$BACKUP_DIR" -maxdepth 1 -name '*.dump' -print)")
[[ $(stat -c %a "$BACKUP_DIR/$name") == 600 && -f "$BACKUP_DIR/last_backup.ok" ]]
PATH="$T/bin:$PATH" "$A/scripts/restore-drill-production-container.sh" "$name"
[[ -f "$BACKUP_DIR/last_restore_drill.ok" ]]
grep -q '^create relay_restore_' "$TRACE"; grep -q '^restore relay_restore_' "$TRACE"; grep -q '^drop relay_restore_' "$TRACE"
printf 'corruption' >> "$BACKUP_DIR/$name"
if PATH="$T/bin:$PATH" "$A/scripts/restore-drill-production-container.sh" "$name"; then exit 1; fi
echo '[PASS] Backup permissions/checksum and isolated restore routing (mocked PostgreSQL)'
# Exercise the update orchestrator with mocked Docker and harmless setup/start.
# No actual daemon, network or database is accessed by this suite.
export TARGET="$B"
cat > "$T/bin/runuser" <<'MOCK'
#!/bin/sh
[ "$1" = -u ] && [ "$3" = -- ] || exit 1
shift 3
exec "$@"
MOCK
cat > "$T/bin/docker" <<'MOCK'
#!/bin/sh
set -eu
case "$1:$2" in
 compose:--project-directory)
   case "$*" in *' config --format json') echo '{}';; *' exec -T postgres pg_dump -Fc -U postgres relay') echo 'synthetic pre-update database';; *) exit 1;; esac;;
 run:--rm) cat >/dev/null; echo 'test_project test_project_pg_data';;
 container:inspect) case "$3" in peermesh-relay|peermesh-relay-backup) exit 0;; *) exit 1;; esac;;
 inspect:--format)
   case "$4" in peermesh-relay-postgres) service=postgres;; peermesh-relay) service=relay;; peermesh-relay-backup) service=relay_backup;; *) exit 1;; esac
   case "$3" in
     *working_dir*) echo "test_project|$TARGET|$service";;
     *Health.Status*) echo healthy;;
     *Mounts*) echo "volume:${MOCK_VOLUME:-test_project_pg_data}";;
     *State.Running*) echo true;;
     *) exit 1;;
   esac;;
 volume:inspect) echo 'test_project|pg_data';;
 *) exit 1;;
esac
MOCK
chmod +x "$T/bin/runuser" "$T/bin/docker"
for f in "$B/scripts/production-preflight.sh" "$A/tools/setup-production.sh" "$A/start.sh"; do
cat > "$f" <<'MOCK'
#!/bin/sh
printf 'mock %s %s\n' "${0##*/}" "$*" >> "$TRACE"
MOCK
chmod +x "$f"
done
# Match the real RI-03 preflight mode: readable, not executable.
chmod 644 "$B/scripts/production-preflight.sh"
printf 'before update\n' > "$B/src/config.js"
if MOCK_VOLUME=wrong PATH="$T/bin:$PATH" "$A/tools/update-production.sh" "$B"; then exit 1; fi
grep -qx 'before update' "$B/src/config.js"
PATH="$T/bin:$PATH" "$A/tools/update-production.sh" "$B"
sha256sum -c "$T/preserved"
[[ $(find "$B/backups" -name 'relay_*.dump' | wc -l) == 1 ]]
grep -q '^mock production-preflight.sh ' "$TRACE"
grep -q 'mock start.sh --build --wait --profiles backup' "$TRACE"
cmp "$A/src/config.js" "$B/src/config.js"
echo '[PASS] Update orchestration: wrong DB volume blocked; backup before copy; profile retained (Docker mocked)'
