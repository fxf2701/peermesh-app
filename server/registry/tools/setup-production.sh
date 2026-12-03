#!/bin/sh
set -eu
umask 077

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname "$0")" && pwd -P)"
REGISTRY_DIR="$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd -P)"

ENV_FILE="$REGISTRY_DIR/.env"
COMPOSE_FILE="$REGISTRY_DIR/docker-compose.yml"
SECRETS_PARENT="/opt/peermesh"
CREDENTIAL="$SECRETS_PARENT/secrets/registry-admin-credentials.json"

info() {
  echo "[SETUP] $*"
}

pass() {
  echo "[SETUP PASS] $*"
}

fail() {
  echo "[SETUP FAIL] $*" >&2
  exit 1
}

usage() {
  cat <<'USAGE'
Usage: sudo ./tools/setup-production.sh

Automatically performs:
  - Fresh Registry installation, or
  - Update of an existing compatible installation

Existing configuration, credentials and data are preserved.

Fresh installation requires an interactive terminal.
USAGE
}

case "${1:-}" in
  --help|-h)
    usage
    exit 0
    ;;
  "")
    ;;
  *)
    fail "Unknown option: $1"
    ;;
esac

[ "$#" -eq 0 ] || fail "Unexpected arguments"

[ "$(id -u)" -eq 0 ] ||
  fail "Root privileges required"

cd "$REGISTRY_DIR"

info "Checking prerequisites"

for CMD in docker stat install find mktemp runuser id
do
  command -v "$CMD" >/dev/null 2>&1 ||
    fail "Required command not found: $CMD"
done

docker compose version >/dev/null
docker info >/dev/null
OP_UID="$(id -u peermesh)" || fail "Missing Registry operator"
OP_GID="$(id -g peermesh)"
[ "$OP_UID" != 0 ] && [ "$OP_UID" != 20001 ] || fail "Invalid operator UID"
[ "$(id -gn peermesh)" = peermesh ] || fail "Operator primary group must be peermesh"
runuser -u peermesh -- docker info >/dev/null || fail "Registry operator cannot access Docker Engine"
runuser -u peermesh -- docker compose version >/dev/null || fail "Registry operator cannot use Docker Compose"

for FILE in \
  .env.example \
  Dockerfile \
  docker-compose.yml \
  start.sh \
  tools/provision-production.sh \
  tools/production-node.sh \
  scripts/generate-production-secrets.js \
  scripts/bootstrap-production-admin.js \
  scripts/finalize-production-admin.js \
  scripts/production-preflight.js
do
  [ -f "$REGISTRY_DIR/$FILE" ] ||
    fail "Required package file missing: $FILE"
done

check_trusted_directory() {
  CURRENT="$1"
  ALLOW_OPERATOR="${2:-0}"

  while :
  do
    [ ! -L "$CURRENT" ] ||
      fail "Unexpected directory symlink: $CURRENT"

    [ -d "$CURRENT" ] ||
      fail "Directory missing: $CURRENT"

    TRUSTED="$(find "$CURRENT" -maxdepth 0 \
      -type d -uid 0 -gid 0 ! -perm /022 -print)"

    if [ -z "$TRUSTED" ]; then
      [ "$ALLOW_OPERATOR" = 1 ] &&
        [ -n "$(find "$CURRENT" -maxdepth 0 -type d \
          -uid "$OP_UID" -gid "$OP_GID" ! -perm /002 -print)" ] ||
        fail "Directory is not managed by root or the trusted operator: $CURRENT"
    fi

    [ "$CURRENT" != "/" ] || break

    CURRENT="$(dirname "$CURRENT")"
  done
}

check_trusted_directory "$REGISTRY_DIR" 1
[ "$(stat -c '%u:%g' "$REGISTRY_DIR")" = "$OP_UID:$OP_GID" ] ||
  fail "Registry installation directory must belong to peermesh"
check_trusted_directory /opt

pass "Prerequisites available"

# --------------------------------------------------
# Detect installation state
# --------------------------------------------------

if [ -f "$ENV_FILE" ] && [ ! -L "$ENV_FILE" ]; then
  MODE="update"

  [ -d "$REGISTRY_DIR/data" ] ||
    fail "Existing installation is missing data directory"

  [ -d "$REGISTRY_DIR/config" ] ||
    fail "Existing installation is missing config directory"

  [ -f "$CREDENTIAL" ] ||
    fail "Existing installation is missing Admin credentials"

  [ ! -L "$CREDENTIAL" ] ||
    fail "Unexpected credentials symlink"

  [ "$(stat -c '%u:%g:%a:%h' "$CREDENTIAL")" \
    = "20001:20001:400:1" ] ||
    fail "Existing credentials require manual verification"

else
  MODE="install"

  for ITEM in \
    "$ENV_FILE" \
    "$REGISTRY_DIR/data" \
    "$REGISTRY_DIR/config" \
    "$CREDENTIAL"
  do
    if [ -e "$ITEM" ] || [ -L "$ITEM" ]; then
      fail "Ambiguous installation state: $ITEM"
    fi
  done

  [ -t 0 ] && [ -t 1 ] ||
    fail "Fresh installation requires an interactive terminal"
fi

info "Deployment mode: $MODE"

if [ ! -e "$SECRETS_PARENT" ] &&
   [ ! -L "$SECRETS_PARENT" ]; then

  [ "$MODE" = "install" ] ||
    fail "Missing production secrets parent"

  install -d -m 0755 -o 0 -g 0 "$SECRETS_PARENT"
fi

check_trusted_directory "$SECRETS_PARENT"

# --------------------------------------------------
# Provision production filesystem
# --------------------------------------------------

# Prepare the utility image before modifying production state.
sh "$SCRIPT_DIR/production-node.sh" prepare

# The existing Compose file declares this network external.
if ! docker network inspect peermesh-net >/dev/null 2>&1; then
  docker network create peermesh-net >/dev/null
fi

info "Preparing production filesystem"

sh "$SCRIPT_DIR/provision-production.sh"

# --------------------------------------------------
# Fresh installation only
# --------------------------------------------------

if [ "$MODE" = "install" ]; then

  info "Generating production secrets"

  TEMP_ENV="$(mktemp "$REGISTRY_DIR/.env.setup.XXXXXX")"
  trap 'rm -f -- "$TEMP_ENV"' EXIT
  sh "$SCRIPT_DIR/production-node.sh" generate \
    < "$ENV_FILE" > "$TEMP_ENV"
  chmod 0600 "$TEMP_ENV"
  chown "$OP_UID:$OP_GID" "$TEMP_ENV"
  mv -f -- "$TEMP_ENV" "$ENV_FILE"
  trap - EXIT
  pass "Production secrets generated"

  info "Setting up Registry Admin credentials"

  sh "$SCRIPT_DIR/production-node.sh" bootstrap
  sh "$SCRIPT_DIR/production-node.sh" finalize

else
  pass "Existing production configuration preserved"
  pass "Existing Admin credentials preserved"
fi

# --------------------------------------------------
# Start Registry
# --------------------------------------------------

info "Building Registry image as deployment user"

docker compose \
  --env-file "$ENV_FILE" \
  -f "$COMPOSE_FILE" \
  build registry

info "Starting Registry as operator peermesh"

runuser -u peermesh -- sh "$REGISTRY_DIR/start.sh"

# --------------------------------------------------
# Health check
# --------------------------------------------------

info "Checking Registry container health"

ATTEMPT=0
MAX_ATTEMPTS=30

while [ "$ATTEMPT" -lt "$MAX_ATTEMPTS" ]
do
  CONTAINER_ID="$(docker compose \
    --env-file "$ENV_FILE" \
    -f "$COMPOSE_FILE" \
    ps -q registry)"

  if [ -n "$CONTAINER_ID" ]; then
    STATUS="$(docker inspect \
      --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}no-healthcheck{{end}}' \
      "$CONTAINER_ID")"

    if [ "$STATUS" = "healthy" ]; then
      pass "Registry container is healthy"
      pass "Deployment completed: $MODE"
      exit 0
    fi
  fi

  ATTEMPT=$((ATTEMPT + 1))

  info "Waiting for Registry health ($ATTEMPT/$MAX_ATTEMPTS)"

  sleep 3
done

fail "Registry health check did not pass"
