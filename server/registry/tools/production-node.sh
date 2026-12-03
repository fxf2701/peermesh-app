#!/bin/sh
set -eu
umask 077

ROOT="$(CDPATH= cd -- "$(dirname "$0")/.." && pwd -P)"
IMAGE="node:22-slim"
SECRETS="/opt/peermesh/secrets"
CREDENTIAL="$SECRETS/registry-admin-credentials.json"

fail() {
  echo "[UTILITY FAIL] $*" >&2
  exit 1
}

case "${1:-}" in
  --help|-h)
    echo "Usage: ./tools/production-node.sh prepare|bootstrap|finalize|reset|recover"
    echo "Root required for bootstrap, finalize and generate; peermesh may run other operations."
    echo "Internal setup/start operations: generate|preflight (read stdin)"
    exit 0
    ;;
esac
[ "$#" -eq 1 ] || fail "Expected one utility operation"
if [ "$(id -u)" -ne 0 ]; then
  [ "$(id -un)" = peermesh ] || fail "Run as peermesh or root"
  case "$1" in
    bootstrap|finalize|generate) fail "Root deployment privileges required" ;;
  esac
fi

prepare() {
  if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
    docker pull "$IMAGE" >&2
  fi
}

check_secrets() {
  for DIR in /opt /opt/peermesh "$SECRETS"; do
    [ -d "$DIR" ] && [ ! -L "$DIR" ] || fail "Unsafe secrets directory: $DIR"
    [ -n "$(find "$DIR" -maxdepth 0 -type d -uid 0 -gid 0 ! -perm /022 -print)" ] ||
      fail "Secrets directory is not root-managed: $DIR"
  done
  [ "$(stat -c '%a' "$SECRETS")" = 700 ] || fail "Secrets directory must be 0700"
}

run_node() {
  docker run --rm --pull=never --network none --read-only --user 0:0 \
    --mount "type=bind,source=$ROOT/scripts,target=/work/scripts,readonly" \
    --entrypoint node "$@"
}

case "$1" in
  prepare)
    prepare
    ;;
  generate)
    run_node -i "$IMAGE" /work/scripts/generate-production-secrets.js
    ;;
  preflight)
    check_secrets
    run_node -i \
      --mount "type=bind,source=$SECRETS,target=$SECRETS,readonly" \
      "$IMAGE" /work/scripts/production-preflight.js --compose-json-stdin
    ;;
  bootstrap|finalize|reset|recover)
    check_secrets
    # These commands are intended for the standalone package on the VPS.
    [ -f "$ROOT/shared/admin-credential-tools.js" ] || fail "Standalone shared modules missing"
    prepare
    case "$1" in
      bootstrap) SCRIPT=bootstrap-production-admin.js ;;
      finalize) SCRIPT=finalize-production-admin.js ;;
      reset) SCRIPT=reset-admin-password.js ;;
      recover) SCRIPT=recover-admin-password.js ;;
    esac
    if [ "$1" = finalize ]; then
      run_node --mount "type=bind,source=$SECRETS,target=$SECRETS" \
        "$IMAGE" /work/scripts/finalize-production-admin.js
    else
      [ -t 0 ] && [ -t 1 ] || fail "Interactive terminal required"
      if [ "$1" = reset ] || [ "$1" = recover ]; then
        # The operator cannot traverse the root-only secrets directory on the
        # host. Check the file from the root utility container instead.
        run_node --mount "type=bind,source=$SECRETS,target=$SECRETS,readonly" \
          "$IMAGE" -e '
            const fs = require("node:fs");
            const { validateCredentialMetadata } = require("/work/scripts/production-preflight.js");
            validateCredentialMetadata(fs.lstatSync(process.argv[1]));
          ' "$CREDENTIAL"
      fi
      run_node -it \
        --mount "type=bind,source=$ROOT/shared,target=/work/shared,readonly" \
        --mount "type=bind,source=$ROOT/src,target=/work/src,readonly" \
        --mount "type=bind,source=$SECRETS,target=$SECRETS" \
        "$IMAGE" "/work/scripts/$SCRIPT" --file "$CREDENTIAL"
      if [ "$1" = reset ] || [ "$1" = recover ]; then
        # Atomic rename replaces the inode; force a new file bind mount.
        sh "$ROOT/start.sh" --force-recreate
      fi
    fi
    ;;
  *) fail "Unknown utility operation" ;;
esac
