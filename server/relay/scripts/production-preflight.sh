#!/bin/sh
set -eu
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)"
fail() { printf '[RELAY PREFLIGHT] FAIL: %s\n' "$*" >&2; exit 1; }
cd "$ROOT"
[ -f .env ] && [ ! -L .env ] || fail 'Missing or unsafe .env; run production setup'
[ -f .peermesh-relay-root ] && [ ! -L .peermesh-relay-root ] || fail 'Missing installation marker; run production setup'
owner="$(stat -c '%u:%g' .peermesh-relay-root)"
[ "$(cat .peermesh-relay-root)" = "peermesh-relay-v1 $owner ready" ] || fail 'Installation has not completed provisioning'
[ "$(stat -c '%u:%g:%a' .env)" = "$owner:600" ] && [ "$(stat -c '%a' .peermesh-relay-root)" = 600 ] || fail 'Unexpected configuration/marker metadata'
[ -f shared/admin-credential-tools.js ] || fail 'Use standalone Relay package'
command -v docker >/dev/null 2>&1 || fail 'Docker is not installed'
docker info >/dev/null 2>&1 || fail 'Docker daemon unavailable'
# Operator cannot read the runtime-owned credential on the host; validate in
# Docker under the exact runtime UID/GID instead of testing host readability.
"$ROOT/tools/production-node.sh" preflight
for dir in data backups logs secrets/relay; do
  [ -d "$dir" ] && [ ! -L "$dir" ] && [ "$(realpath -- "$dir")" = "$ROOT/$dir" ] || fail "Missing or unsafe runtime directory: $dir"
done
docker run --rm --pull=never --network none --read-only --user 20002:20002 \
  --mount "type=bind,source=$ROOT/data,target=/runtime/data" \
  --mount "type=bind,source=$ROOT/backups,target=/runtime/backups" \
  --mount "type=bind,source=$ROOT/logs,target=/runtime/logs" \
  --mount "type=bind,source=$ROOT/secrets/relay,target=/runtime/credentials" \
  --entrypoint node node:20-alpine -e 'const fs=require("node:fs"); for(const n of ["data","backups","logs","credentials"]){const p="/runtime/"+n,s=fs.lstatSync(p); if(!s.isDirectory()||s.uid!==20002||s.gid!==20002||(s.mode&4095)!==448)process.exit(1); fs.accessSync(p,fs.constants.R_OK|fs.constants.W_OK|fs.constants.X_OK);}' || fail 'Runtime directory access/metadata invalid'
echo '[RELAY PREFLIGHT] Runtime directory access: PASS'
# Validate Compose's actual interpolation, including shell overrides, without
# printing secrets. Do not pipe directly: a failing Compose command must fail.
CONFIG="$(docker compose --project-directory "$ROOT" -f "$ROOT/docker-compose.yml" --env-file "$ROOT/.env" config --format json 2>/dev/null)" || fail 'Compose configuration invalid'
printf '%s' "$CONFIG" | docker run --rm -i --pull=never --network none --read-only --user 20002:20002 \
  --mount "type=bind,source=$ROOT/scripts/check-production-config.js,target=/validator.js,readonly" \
  --entrypoint node node:20-alpine /validator.js || fail 'Effective production configuration invalid'
unset CONFIG
echo '[RELAY PREFLIGHT] PASS'
