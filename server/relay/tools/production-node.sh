#!/bin/sh
set -eu
umask 077
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)"
IMAGE=node:20-alpine
AUTH_DIR="$ROOT/secrets/relay"
fail() { echo "[UTILITY FAIL] $*" >&2; exit 1; }
[ "$#" -eq 1 ] || fail 'Usage: production-node.sh prepare|generate|bootstrap|preflight|reset|recover'
case "$1" in
  prepare) docker image inspect "$IMAGE" >/dev/null 2>&1 || docker pull "$IMAGE" >&2; exit ;;
  generate|bootstrap|preflight|reset|recover) ;;
  *) fail 'Unknown operation' ;;
esac
[ -f "$ROOT/shared/admin-credential-tools.js" ] || fail 'Use standalone Relay package'
docker image inspect "$IMAGE" >/dev/null 2>&1 || fail 'Run production-node.sh prepare first'
run_node() {
  docker run --rm --pull=never --network none --read-only --user 20002:20002 \
    --mount "type=bind,source=$ROOT/scripts,target=/work/scripts,readonly" \
    --mount "type=bind,source=$ROOT/shared,target=/work/shared,readonly" \
    --mount "type=bind,source=$ROOT/src,target=/work/src,readonly" \
    --entrypoint node "$@"
}
if [ "$1" = generate ]; then
  run_node -i "$IMAGE" /work/scripts/generate-production-secrets.js
  exit
fi
# Use the runtime identity for both validation and writes. Docker mounts only
# the credentials directory, not .env or the installation root.
# The operator may not be able to traverse this directory on the host.
if [ "$1" = preflight ]; then
  run_node --mount "type=bind,source=$AUTH_DIR,target=/credentials,readonly" \
    "$IMAGE" -e 'const fs=require("node:fs"); for (const [p,mode,dir] of [["/credentials",448,true],["/credentials/admin_auth.json",384,false]]) {const s=fs.lstatSync(p); if ((dir?!s.isDirectory():!s.isFile()||s.nlink!==1)||s.uid!==20002||s.gid!==20002||(s.mode&4095)!==mode) {console.error("Invalid credential metadata");process.exit(1);}}'
  run_node --mount "type=bind,source=$AUTH_DIR,target=/credentials,readonly" \
    "$IMAGE" /work/scripts/check-admin-credentials.js /credentials/admin_auth.json
  exit
fi
[ -t 0 ] && [ -t 1 ] || fail 'Interactive terminal required'
case "$1" in
  bootstrap) SCRIPT=bootstrap-production-admin.js ;;
  reset) SCRIPT=set-admin-password.js ;;
  recover) SCRIPT=recover-admin-password.js ;;
esac
if [ "$1" != bootstrap ]; then
  "$ROOT/tools/production-node.sh" preflight
fi
run_node -it --mount "type=bind,source=$AUTH_DIR,target=/credentials" \
  "$IMAGE" "/work/scripts/$SCRIPT" --file /credentials/admin_auth.json
