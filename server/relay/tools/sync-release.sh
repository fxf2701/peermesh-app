#!/bin/sh
# Internal helper: copy only the incoming release manifest, never runtime state.
set -eu
umask 077
SRC="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)"
fail() { echo "[SYNC FAIL] $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || fail 'Run with root privileges'
[ "$#" = 2 ] || fail 'Usage: sync-release.sh --check|--apply TARGET'
case "$1" in --check|--apply) MODE="$1";; *) fail 'Invalid mode';; esac
DST="$2"
[ -d "$DST" ] && [ "$(realpath -- "$DST")" = "$DST" ] || fail 'Target must be a canonical absolute directory'
case "$DST/" in "$SRC/"*) fail 'Target overlaps source';; esac
case "$SRC/" in "$DST/"*) fail 'Source overlaps target';; esac
marker="$DST/.peermesh-relay-root"
[ -f "$marker" ] && [ ! -L "$marker" ] && [ "$(stat -c %h "$marker")" = 1 ] || fail 'Target has no safe installation marker'
owner="$(stat -c '%u:%g' "$marker")"
[ "$(stat -c '%a' "$marker")" = 600 ] && [ "$(cat "$marker")" = "peermesh-relay-v1 $owner ready" ] || fail 'Target not provisioned'
[ "$(stat -c '%u:%g:%a' "$DST")" = "$owner:750" ] || fail 'Target ownership/mode mismatch'
manifest="$SRC/tools/standalone-files.txt"
[ -f "$manifest" ] && [ ! -L "$manifest" ] || fail 'Missing manifest'
files() { sed '/^#/d; /^$/d' "$manifest"; printf '%s\n' shared/admin-credential-tools.js shared/admin-password-policy.js; }
# Validate the entire input before modifying any target file.
# No deletions: obsolete/unknown operator files are retained.
for f in $(files); do
  case "$f" in /*|../*|*/../*|*/..|./*|*/./*|*//*|*[!a-zA-Z0-9_./-]*) fail 'Unsafe manifest path';; esac
  case "$f" in .dockerignore|.env.example|Dockerfile|docker-compose.yml|docker-entrypoint.sh|package.json|package-lock.json|start.sh|stop.sh|src/*|scripts/*|tools/*|migrations/*|docs/*|shared/*|config/*) ;; *) fail "Non-release path: $f";; esac
  case "$f" in config/admin_auth.example.json) ;; config/admin_auth*|config/config.json) fail "Runtime config in manifest: $f";; esac
  [ -f "$SRC/$f" ] && [ ! -L "$SRC/$f" ] && [ "$(realpath -- "$SRC/$f")" = "$SRC/$f" ] || fail "Unsafe or missing source: $f"
  [ "$(realpath -m -- "$DST/$f")" = "$DST/$f" ] || fail "Unsafe target path: $f"
  if [ -e "$DST/$f" ] || [ -L "$DST/$f" ]; then
    [ -f "$DST/$f" ] && [ ! -L "$DST/$f" ] && [ "$(stat -c %h "$DST/$f")" = 1 ] || fail "Unsafe target file: $f"
  fi
done
[ "$MODE" = --apply ] || { echo '[SYNC PASS] Release and target validated (no changes)'; exit 0; }
for f in $(files); do
  # SQL initialization/schema files and examples are release assets. Existing
  # operational config (monitoring, systemd, etc.) belongs to the operator.
  case "$f" in config/init.sql|config/schema.sql|config/schema_partitioned.sql|config/*.example.json) ;; config/*) [ ! -e "$DST/$f" ] || continue;; esac
  parent="$(dirname "$DST/$f")"
  mkdir -p -- "$parent"
  tmp="$(mktemp "$parent/.release.XXXXXXXX")"
  trap 'rm -f -- "$tmp"' EXIT
  mode=644; [ ! -x "$SRC/$f" ] || mode=755
  install -m "$mode" -o "${owner%:*}" -g "${owner#*:}" -- "$SRC/$f" "$tmp"
  mv -fT -- "$tmp" "$DST/$f"
  trap - EXIT
done
echo '[SYNC PASS] Release updated; runtime state and operator configuration preserved'
