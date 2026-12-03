#!/bin/sh
set -eu
umask 077
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)"
fail() { echo "[SETUP FAIL] $*" >&2; exit 1; }
usage() { echo 'Usage: sudo ./tools/setup-production.sh [--prepare-only] [--operator USER]'; echo 'Default: provision, build, start and wait for health. --prepare-only skips startup.'; }
OPERATOR="${SUDO_USER:-}"
PREPARE=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --help|-h) usage; exit 0;;
    --prepare-only) PREPARE=1;;
    --operator) shift; [ "$#" -gt 0 ] || fail 'Missing operator'; OPERATOR="$1";;
    *) fail 'Unknown option';;
  esac
  shift
done
[ "$(id -u)" = 0 ] || fail 'Run as root'
[ -n "$OPERATOR" ] || fail 'Specify --operator USER'
OP_UID="$(id -u "$OPERATOR")"; OP_GID="$(id -g "$OPERATOR")"
[ "$OP_UID" != 0 ] && [ "$OP_UID" != 20002 ] || fail 'Invalid operator UID'
cd "$ROOT"
[ -f shared/admin-credential-tools.js ] || fail 'Use standalone Relay package'
for cmd in docker runuser stat install mktemp realpath; do command -v "$cmd" >/dev/null || fail "Missing command: $cmd"; done
docker info >/dev/null; docker compose version >/dev/null
runuser -u "$OPERATOR" -- docker info >/dev/null || fail 'Operator cannot access Docker'
runuser -u "$OPERATOR" -- docker compose version >/dev/null || fail 'Operator cannot use Docker Compose'
if [ ! -f secrets/relay/admin_auth.json ]; then
  [ -t 0 ] && [ -t 1 ] || fail 'Fresh Admin bootstrap requires an interactive terminal'
fi
./tools/production-node.sh prepare
./tools/provision-production.sh "$OPERATOR"
if [ ! -e .env ]; then
  TEMP_ENV="$(mktemp "$ROOT/.env.setup.XXXXXXXX")"
  trap 'rm -f -- "$TEMP_ENV"' EXIT
  ./tools/production-node.sh generate < .env.example > "$TEMP_ENV"
  chown "$OP_UID:$OP_GID" "$TEMP_ENV"; chmod 600 "$TEMP_ENV"
  # Publish without clobbering an existing configuration.
  ln -- "$TEMP_ENV" .env || fail 'Configuration already exists'
  rm -f -- "$TEMP_ENV"; trap - EXIT
  echo '[SETUP PASS] Local production configuration generated'
else
  echo '[SETUP PASS] Existing configuration preserved'
fi
if [ ! -e secrets/relay/admin_auth.json ]; then
  ./tools/production-node.sh bootstrap
else
  echo '[SETUP PASS] Existing Admin credentials preserved'
fi
./tools/production-node.sh preflight
MARKER_TEMP="$(mktemp "$ROOT/.marker.setup.XXXXXXXX")"
trap 'rm -f -- "$MARKER_TEMP"' EXIT
printf 'peermesh-relay-v1 %s:%s ready\n' "$OP_UID" "$OP_GID" > "$MARKER_TEMP"
chown "$OP_UID:$OP_GID" "$MARKER_TEMP"; chmod 600 "$MARKER_TEMP"
mv -f -- "$MARKER_TEMP" "$ROOT/.peermesh-relay-root"
trap - EXIT
if [ "$PREPARE" = 1 ]; then
  echo '[SETUP PASS] Provisioning complete (containers not started)'
  exit 0
fi
# Use the operator identity for Compose, not the root deployment identity.
runuser -u "$OPERATOR" -- "$ROOT/start.sh" --build --wait
echo '[SETUP PASS] Relay and PostgreSQL healthy'
