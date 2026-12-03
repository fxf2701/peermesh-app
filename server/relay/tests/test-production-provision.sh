#!/bin/sh
set -eu
# Filesystem-only regression. Docker inventory is mocked; no real containers,
# volumes, credentials or production paths are accessed.
[ "$(id -u)" = 0 ] || { echo 'Run with sudo for numeric ownership checks' >&2; exit 1; }
OPERATOR="${1:-nobody}"
UID_OP="$(id -u "$OPERATOR")"; GID_OP="$(id -g "$OPERATOR")"
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)"
TMP="$(mktemp -d)"
trap 'rm -rf -- "$TMP"' EXIT
mkdir "$TMP/bin"
cat > "$TMP/bin/docker" <<'MOCK'
#!/bin/sh
case "$1:$2" in
  container:inspect) [ "${MOCK_CONTAINER:-0}" = 1 ]; ;;
  volume:ls) if [ "${MOCK_VOLUME:-0}" = 1 ]; then echo fake_volume; fi;;
  *) exit 99;;
esac
MOCK
chmod +x "$TMP/bin/docker"
export PATH="$TMP/bin:$PATH"
"$ROOT/tools/package-standalone.sh" "$TMP/relay"
P="$TMP/relay"
expect_fail() { if "$@" > "$TMP/fail.log" 2>&1; then echo 'Expected failure' >&2; exit 1; fi; }
MOCK_CONTAINER=1 expect_fail "$P/tools/provision-production.sh" "$OPERATOR"
[ ! -e "$P/.peermesh-relay-root" ]
MOCK_VOLUME=1 expect_fail "$P/tools/provision-production.sh" "$OPERATOR"
[ ! -e "$P/.peermesh-relay-root" ]
printf 'synthetic legacy\n' > "$P/.env"
expect_fail "$P/tools/provision-production.sh" "$OPERATOR"
[ "$(cat "$P/.env")" = 'synthetic legacy' ]
rm "$P/.env"
"$P/tools/provision-production.sh" "$OPERATOR"
[ "$(stat -c '%u:%g:%a' "$P")" = "$UID_OP:$GID_OP:750" ]
for path in secrets/relay data logs backups; do [ "$(stat -c '%u:%g:%a' "$P/$path")" = 20002:20002:700 ]; done
[ "$(cat "$P/.peermesh-relay-root")" = "peermesh-relay-v1 $UID_OP:$GID_OP pending" ]
printf 'synthetic env\n' > "$P/.env"; chown "$UID_OP:$GID_OP" "$P/.env"; chmod 600 "$P/.env"
printf 'synthetic auth\n' > "$P/secrets/relay/admin_auth.json"; chown 20002:20002 "$P/secrets/relay/admin_auth.json"; chmod 600 "$P/secrets/relay/admin_auth.json"
printf 'synthetic data\n' > "$P/data/probe"
printf 'peermesh-relay-v1 %s:%s ready\n' "$UID_OP" "$GID_OP" > "$P/.peermesh-relay-root"
"$P/tools/provision-production.sh" "$OPERATOR"
[ "$(cat "$P/.env")" = 'synthetic env' ]; [ "$(cat "$P/secrets/relay/admin_auth.json")" = 'synthetic auth' ]; [ "$(cat "$P/data/probe")" = 'synthetic data' ]
rm "$P/secrets/relay/admin_auth.json"
expect_fail "$P/tools/provision-production.sh" "$OPERATOR"
[ ! -e "$P/secrets/relay/admin_auth.json" ]
# Missing marker and symlink paths must never be adopted.
"$ROOT/tools/package-standalone.sh" "$TMP/symlink"
ln -s "$P/data" "$TMP/symlink/data"
expect_fail "$TMP/symlink/tools/provision-production.sh" "$OPERATOR"
[ ! -e "$TMP/symlink/.peermesh-relay-root" ]
echo '[PASS] Provision ownership, pending/ready marker, legacy and collision rejection, rerun preservation, missing credentials and symlink rejection (Docker inventory mocked)'
