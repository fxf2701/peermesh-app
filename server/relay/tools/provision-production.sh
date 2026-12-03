#!/bin/sh
set -eu
umask 077
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)"
MARKER="$ROOT/.peermesh-relay-root"
fail() { echo "[PROVISION FAIL] $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || fail 'Run as root'
[ "$#" = 1 ] || fail 'Usage: provision-production.sh OPERATOR'
OP_UID="$(id -u "$1")"; OP_GID="$(id -g "$1")"
[ "$OP_UID" != 0 ] && [ "$OP_UID" != 20002 ] || fail 'Invalid operator UID'
OWNER="$OP_UID:$OP_GID"
[ -f "$ROOT/shared/admin-credential-tools.js" ] && [ -f "$ROOT/tools/standalone-files.txt" ] || fail 'Use standalone package, not development source'
cd "$ROOT"
exists() { [ -e "$1" ] || [ -L "$1" ]; }
check_file() {
  [ -f "$1" ] && [ ! -L "$1" ] && [ "$(stat -c %h "$1")" = 1 ] || fail "Unsafe file: $1"
}
check_dir() { [ -d "$1" ] && [ ! -L "$1" ] || fail "Unsafe directory: $1"; }
check_path() { [ "$(realpath -m -- "$1")" = "$1" ] || fail "Symlink in path: $1"; }
for item in "$ROOT" "$ROOT/.env" "$MARKER" "$ROOT/secrets" "$ROOT/secrets/relay" "$ROOT/secrets/relay/admin_auth.json" "$ROOT/data" "$ROOT/logs" "$ROOT/backups"; do check_path "$item"; done
# Refuse to adopt a legacy installation. RI-04 will handle migration.
if ! exists "$MARKER"; then
  for item in .env secrets data backups logs; do
    if exists "$item"; then fail "Existing runtime state without marker: $item (no changes made)"; fi
  done
  for name in peermesh-relay peermesh-relay-postgres peermesh-relay-backup peermesh-relay-prometheus peermesh-relay-grafana; do
    if docker container inspect "$name" >/dev/null 2>&1; then fail "Existing Relay container: $name"; fi
  done
  # Compose labels identify old Relay volumes even after compose down.
  project="$(basename "$ROOT" | LC_ALL=C tr '[:upper:]' '[:lower:]')"
  # Production Compose project/volume identity is handled fully in RI-04.
  volumes="$(docker volume ls -q --filter label=com.docker.compose.volume=pg_data --filter "label=com.docker.compose.project=$project")"
  if [ -n "$volumes" ]; then fail 'Existing pg_data volume for this Compose project; verify installation before provisioning'; fi
else
  check_file "$MARKER"
  [ "$(stat -c '%u:%g:%a' "$MARKER")" = "$OWNER:600" ] || fail 'Invalid marker metadata'
  case "$(cat "$MARKER")" in
    "peermesh-relay-v1 $OWNER pending") ;;
    "peermesh-relay-v1 $OWNER ready")
      for item in .env secrets secrets/relay secrets/relay/admin_auth.json data backups logs; do
        exists "$item" || fail "Initialized installation missing $item; do not reinitialize"
      done ;;
    *) fail 'Installation marker does not match operator or format' ;;
  esac
fi
# Validate existing state before creating anything. Never recursively chown runtime data.
for item in secrets secrets/relay data backups logs; do
  if exists "$item"; then
    check_dir "$item"
    case "$item" in secrets) expected="$OWNER:700";; *) expected=20002:20002:700;; esac
    [ "$(stat -c '%u:%g:%a' "$item")" = "$expected" ] || fail "Unexpected directory metadata: $item"
  fi
done
for item in .env secrets/relay/admin_auth.json; do
  if exists "$item"; then
    check_file "$item"
    case "$item" in .env) expected="$OWNER:600";; *) expected=20002:20002:600;; esac
    [ "$(stat -c '%u:%g:%a' "$item")" = "$expected" ] || fail "Unexpected file metadata: $item"
  fi
done
# Release files only; no recursive ownership changes to runtime directories.
release_files() { sed '/^#/d; /^$/d' tools/standalone-files.txt; printf '%s\n' shared/admin-credential-tools.js shared/admin-password-policy.js; }
for item in $(release_files); do
  case "$item" in /*|../*|*/../*|*/..|*[!a-zA-Z0-9_./-]*) fail 'Invalid manifest path';; esac
  check_path "$ROOT/$item"; check_file "$item"
done
if ! exists "$MARKER"; then
  (set -C; printf 'peermesh-relay-v1 %s pending\n' "$OWNER" > "$MARKER") || fail 'Cannot create marker'
  chown "$OWNER" "$MARKER"; chmod 600 "$MARKER"
fi
# Source must be readable inside non-root utility containers. Root directory
# remains operator-only on the host; Docker mounts selected children directly.
for item in $(release_files); do
  chown "$OWNER" "$item"
  if [ -x "$item" ]; then chmod 755 "$item"; else chmod 644 "$item"; fi
  parent="$(dirname "$item")"
  while [ "$parent" != . ]; do
    chown "$OWNER" "$parent"; chmod 755 "$parent"
    parent="$(dirname "$parent")"
  done
done
chown "$OWNER" "$ROOT"; chmod 750 "$ROOT"
for item in secrets secrets/relay data backups logs; do
  if ! exists "$item"; then
    case "$item" in secrets) install -d -m 700 -o "$OP_UID" -g "$OP_GID" "$item";; *) install -d -m 700 -o 20002 -g 20002 "$item";; esac
  fi
done
echo '[PROVISION PASS] Installation filesystem ready'
