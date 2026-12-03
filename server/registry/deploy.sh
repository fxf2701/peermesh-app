#!/bin/sh
set -eu

SERVICE_NAME="registry"
SCRIPT_DIR="$(CDPATH= cd -- "$(dirname "$0")" && pwd)"
SERVER_ROOT="$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)"
ENV_FILE="$SERVER_ROOT/.env.dev"

usage() {
  cat <<'EOF'
Usage:
  deploy.sh [options] [user@host[:/absolute/remote/path]]

Default:
  Build standalone package, sync, setup, start and health check.

Options:
  --dry-run       Preview without changing the VPS
  --sync-only     Sync package without running setup
  --apply-only    Setup an already synchronized package
  --apply         Same as default full deployment
  --delete        Delete obsolete non-excluded package files
  --health-check  Run additional configured health check
  --port PORT     SSH port
  --remote PATH   Remote installation directory
  --help          Show this help

Without an explicit target, deployment configuration is read
from server/.env.dev.

Remote deployment requires root or non-interactive sudo.
The Registry operator and package owner are peermesh.
EOF
}

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "Missing required command: $1" >&2
    exit 1
  fi
}

read_dotenv_value() {
  key="$1"
  file="$2"
  [ -f "$file" ] || return 0
  awk -v key="$key" '
    index($0, key "=") == 1 {
      value = substr($0, length(key) + 2)
      sub(/^[[:space:]]+/, "", value)
      sub(/[[:space:]]+$/, "", value)
      if (value ~ /^".*"$/ || value ~ /^'\''.*'\''$/) {
        value = substr(value, 2, length(value) - 2)
      }
      print value
      exit
    }
  ' "$file"
}

DRY_RUN=0
DELETE=0
SSH_PORT=""
REMOTE_SPEC=""
REMOTE_PATH=""
REMOTE_USER=""
APPLY=1
SYNC_ONLY=0
APPLY_ONLY=0
HEALTH_CHECK=0
POST_SYNC_CMD=""
HEALTHCHECK_CMD=""

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run)
      DRY_RUN=1
      ;;
    --delete)
      DELETE=1
      ;;
    --apply)
      APPLY=1
      ;;
    --sync-only)
      SYNC_ONLY=1
      ;;
    --apply-only)
      APPLY=1
      APPLY_ONLY=1
      ;;
    --health-check)
      HEALTH_CHECK=1
      ;;
    --port)
      shift
      [ $# -gt 0 ] || { echo "Missing value after --port" >&2; exit 1; }
      SSH_PORT="$1"
      ;;
    --post-sync-cmd)
      shift
      [ $# -gt 0 ] || { echo "Missing value after --post-sync-cmd" >&2; exit 1; }
      POST_SYNC_CMD="$1"
      ;;
    --healthcheck-cmd)
      shift
      [ $# -gt 0 ] || { echo "Missing value after --healthcheck-cmd" >&2; exit 1; }
      HEALTHCHECK_CMD="$1"
      ;;
    --remote)
      shift
      [ $# -gt 0 ] || { echo "Missing value after --remote" >&2; exit 1; }
      REMOTE_PATH="$1"
      ;;
    --help|-h)
      usage
      exit 0
      ;;
    -*)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
    *)
      if [ -n "$REMOTE_SPEC" ]; then
        echo "Unexpected extra argument: $1" >&2
        usage >&2
        exit 1
      fi
      REMOTE_SPEC="$1"
      ;;
  esac
  shift
done

ENV_REMOTE_USER="$(read_dotenv_value REGISTRY_DEPLOY_USER "$ENV_FILE")"
ENV_REMOTE_HOST="$(read_dotenv_value REGISTRY_DEPLOY_HOST "$ENV_FILE")"
ENV_REMOTE_PORT="$(read_dotenv_value REGISTRY_DEPLOY_PORT "$ENV_FILE")"
ENV_REMOTE_PATH="$(read_dotenv_value REGISTRY_DEPLOY_PATH "$ENV_FILE")"
ENV_POST_SYNC_CMD="$(read_dotenv_value REGISTRY_DEPLOY_POST_SYNC_CMD "$ENV_FILE")"
ENV_HEALTHCHECK_CMD="$(read_dotenv_value REGISTRY_DEPLOY_HEALTHCHECK_CMD "$ENV_FILE")"

if [ -z "$REMOTE_SPEC" ]; then
  REMOTE_USER="${ENV_REMOTE_USER:-}"
  REMOTE_HOST="${ENV_REMOTE_HOST:-}"
  if [ -z "$SSH_PORT" ]; then
    SSH_PORT="${ENV_REMOTE_PORT:-}"
  fi
  if [ -z "$REMOTE_PATH" ]; then
    REMOTE_PATH="${ENV_REMOTE_PATH:-}"
  fi
  if [ -n "$REMOTE_HOST" ]; then
    if [ -n "$REMOTE_USER" ]; then
      REMOTE_SPEC="$REMOTE_USER@$REMOTE_HOST"
    else
      REMOTE_SPEC="$REMOTE_HOST"
    fi
  fi
fi

[ -n "$REMOTE_SPEC" ] || { usage >&2; exit 1; }

if [ -n "$POST_SYNC_CMD" ]; then
  echo "Custom post-sync commands are no longer supported." >&2
  echo "Production setup uses tools/setup-production.sh." >&2
  exit 1
fi

if [ -n "$ENV_POST_SYNC_CMD" ]; then
  echo "[DEPLOY INFO] Legacy post-sync configuration ignored"
fi

if [ -z "$HEALTHCHECK_CMD" ]; then
  HEALTHCHECK_CMD="${ENV_HEALTHCHECK_CMD:-}"
fi

case "$REMOTE_SPEC" in
  *:*)
    if [ -n "$REMOTE_PATH" ]; then
      echo "Do not use --remote together with user@host:/path form" >&2
      exit 1
    fi
    REMOTE_HOST="${REMOTE_SPEC%%:*}"
    REMOTE_PATH="${REMOTE_SPEC#*:}"
    ;;
  *)
    REMOTE_HOST="$REMOTE_SPEC"
    ;;
esac

[ -n "$REMOTE_PATH" ] || {
  echo "Remote path is required. Pass user@host:/path or --remote /path." >&2
  exit 1
}

require_cmd rsync
require_cmd ssh

if [ "$SYNC_ONLY" -eq 1 ]; then
  [ "$APPLY_ONLY" -eq 0 ] || {
    echo "[DEPLOY FAIL] Conflicting deployment modes" >&2
    exit 1
  }
  APPLY=0
fi

fail() {
  echo "[DEPLOY FAIL] $*" >&2
  exit 1
}

info() {
  echo "[DEPLOY] $*"
}

# Restrict remote path syntax for SSH and rsync.
REMOTE_PATH="${REMOTE_PATH%/}"

case "$REMOTE_PATH" in
  /*) ;;
  *) fail "Remote path must be absolute" ;;
esac

case "$REMOTE_PATH/" in
  *[!a-zA-Z0-9_./-]*|*//*|*/../*|*/./*)
    fail "Unsafe remote path"
    ;;
esac

case "$REMOTE_PATH" in
  ""|/opt|/opt/peermesh|/opt/peermesh/secrets|/opt/peermesh/secrets/*)
    fail "Protected remote path"
    ;;
esac

case "$REMOTE_HOST" in
  ""|-*|*[!a-zA-Z0-9_.@-]*)
    fail "Invalid SSH target"
    ;;
esac

case "$SSH_PORT" in
  "") ;;
  *[!0-9]*) fail "Invalid SSH port" ;;
esac

ssh_run() {
  if [ -n "$SSH_PORT" ]; then
    ssh -p "$SSH_PORT" "$REMOTE_HOST" "$@"
  else
    ssh "$REMOTE_HOST" "$@"
  fi
}

ssh_terminal() {
  if [ -n "$SSH_PORT" ]; then
    ssh -t -p "$SSH_PORT" "$REMOTE_HOST" "$@"
  else
    ssh -t "$REMOTE_HOST" "$@"
  fi
}

# Build the package before modifying anything on the VPS.
if [ "$APPLY_ONLY" -eq 0 ]; then
  PACKAGE_ROOT="$(mktemp -d)"
  PACKAGE_DIR="$PACKAGE_ROOT/registry"

  cleanup_package() {
    rm -rf -- "$PACKAGE_ROOT"
  }

  trap cleanup_package 0
  trap 'exit 129' HUP
  trap 'exit 130' INT
  trap 'exit 143' TERM

  info "Creating standalone package"

  "$SCRIPT_DIR/tools/package-standalone.sh" "$PACKAGE_DIR"

  test -f "$PACKAGE_DIR/tools/setup-production.sh" ||
    fail "Production setup script missing from package"
fi

# Determine remote privilege model.
info "Checking remote administrative privileges"

REMOTE_UID="$(ssh_run 'id -u')"

if [ "$REMOTE_UID" = "0" ]; then
  ROOT_PREFIX=""
  REMOTE_RSYNC="rsync"
else
  ssh_run 'sudo -n true' ||
    fail "Remote root or non-interactive sudo required"

  ROOT_PREFIX="sudo -n "
  REMOTE_RSYNC="sudo -n rsync"
fi

# Read-only remote validation. No sync or setup yet.
info "Checking remote prerequisites and installation state"

REMOTE_STATE="$(ssh_run \
  "${ROOT_PREFIX}sh -s -- '$REMOTE_PATH' '$APPLY_ONLY'" <<'REMOTE'
set -eu

TARGET="$1"
APPLY_ONLY="$2"
CREDENTIAL="/opt/peermesh/secrets/registry-admin-credentials.json"
OPERATOR=peermesh

fail() {
  echo "[REMOTE FAIL] $*" >&2
  exit 1
}

exists() {
  [ -e "$1" ] || [ -L "$1" ]
}

trusted_chain() {
  CURRENT="$1"
  ALLOW_OPERATOR="${2:-0}"

  while :
  do
    if exists "$CURRENT"; then
      [ ! -L "$CURRENT" ] ||
        fail "Directory symlink: $CURRENT"

      [ -d "$CURRENT" ] ||
        fail "Not a directory: $CURRENT"

      if [ -n "$(find "$CURRENT" -maxdepth 0 \
        -type d -uid 0 -gid 0 ! -perm /022 -print)" ]; then
        :
      elif [ "$ALLOW_OPERATOR" = 1 ] &&
        [ -n "$(find "$CURRENT" -maxdepth 0 -type d \
          -uid "$OP_UID" -gid "$OP_GID" ! -perm /002 -print)" ]; then
        :
      else
        fail "Directory is not managed by root or the trusted operator: $CURRENT"
      fi
    fi

    [ "$CURRENT" != "/" ] || break
    CURRENT="$(dirname "$CURRENT")"
  done
}

check_metadata() {
  [ ! -L "$1" ] ||
    fail "Unexpected symlink: $1"

  [ "$(stat -c '%u:%g:%a' "$1")" = "$2" ] ||
    fail "Unexpected ownership or permissions: $1"
}

[ "$(id -u)" = "0" ] ||
  fail "Root privileges required"

for CMD in docker rsync stat install find runuser id
do
  command -v "$CMD" >/dev/null 2>&1 ||
    fail "Missing dependency: $CMD"
done

docker compose version >/dev/null
docker info >/dev/null

OP_UID="$(id -u "$OPERATOR")" || fail "Missing Registry operator: $OPERATOR"
OP_GID="$(id -g "$OPERATOR")"
[ "$OP_UID" != 0 ] || fail "Operator must not be root"
[ "$OP_UID" != 20001 ] || fail "Operator UID collides with Registry runtime"
[ "$(id -gn "$OPERATOR")" = peermesh ] || fail "Operator primary group must be peermesh"
runuser -u "$OPERATOR" -- docker info >/dev/null ||
  fail "Registry operator cannot access Docker Engine"
runuser -u "$OPERATOR" -- docker compose version >/dev/null ||
  fail "Registry operator cannot use Docker Compose"

trusted_chain "$TARGET" 1
trusted_chain /opt/peermesh/secrets
if exists /opt/peermesh/secrets; then
  check_metadata /opt/peermesh/secrets "0:0:700"
fi
if [ -d "$TARGET" ]; then
  [ "$(stat -c '%u:%g' "$TARGET")" = "$OP_UID:$OP_GID" ] ||
    fail "Registry installation directory must belong to peermesh"
fi

if [ -d "$TARGET" ]; then
  # Reject non-empty directories that do not look like Registry.
  if [ -n "$(find "$TARGET" -mindepth 1 -maxdepth 1 -print -quit)" ]; then
    [ -f "$TARGET/package.json" ] &&
    [ -f "$TARGET/docker-compose.yml" ] &&
    [ -f "$TARGET/start.sh" ] ||
      fail "Target is not a recognized Registry directory"
  fi
fi

if [ "$APPLY_ONLY" -eq 1 ]; then
  [ -f "$TARGET/tools/setup-production.sh" ] ||
    fail "No synchronized setup package"
fi

if exists "$TARGET/.env"; then
  [ -f "$TARGET/.env" ] ||
    fail "Invalid .env file"

  [ -d "$TARGET/data" ] ||
    fail "Missing data directory"

  [ -d "$TARGET/config" ] ||
    fail "Missing config directory"

  [ -f "$CREDENTIAL" ] ||
    fail "Missing Admin credentials"

  check_metadata "$TARGET/.env" "$OP_UID:$OP_GID:600"
  [ "$(stat -c '%h' "$TARGET/.env")" = 1 ] || fail "Invalid .env link count"
  check_metadata "$TARGET/data" "20001:20001:700"
  check_metadata "$TARGET/config" "$OP_UID:$OP_GID:755"
  check_metadata /opt/peermesh/secrets "0:0:700"
  check_metadata "$CREDENTIAL" "20001:20001:400"

  [ "$(stat -c '%h' "$CREDENTIAL")" = "1" ] ||
    fail "Invalid credentials link count"

  printf '%s\n' update
else
  for ITEM in "$TARGET/data" "$TARGET/config" "$CREDENTIAL"
  do
    if exists "$ITEM"; then
      fail "Ambiguous installation state: $ITEM"
    fi
  done

  if docker container inspect peermesh-registry \
    >/dev/null 2>&1; then
    fail "Registry container already exists"
  fi

  printf '%s\n' install
fi
REMOTE
)"

case "$REMOTE_STATE" in
  install|update) ;;
  *) fail "Unable to determine remote installation state" ;;
esac

info "Remote deployment mode: $REMOTE_STATE"

# Stop before sync if a fresh setup cannot ask for a password.
if [ "$DRY_RUN" -eq 0 ] &&
   [ "$APPLY" -eq 1 ] &&
   [ "$REMOTE_STATE" = "install" ]; then
  [ -t 0 ] && [ -t 1 ] ||
    fail "Fresh installation requires an interactive terminal"
fi

if [ "$DRY_RUN" -eq 1 ]; then
  echo "[DRY RUN] Remote validation passed"
  echo "[DRY RUN] Mode: $REMOTE_STATE"
  echo "[DRY RUN] Target: $REMOTE_HOST:$REMOTE_PATH"
  echo "[DRY RUN] Sync enabled: $((1 - APPLY_ONLY))"
  echo "[DRY RUN] Setup enabled: $APPLY"
  echo "[DRY RUN] No remote files changed"
  exit 0
fi

if [ "$APPLY_ONLY" -eq 0 ]; then
  info "Preparing remote installation directory"

  ssh_run \
    "${ROOT_PREFIX}sh -c 'if [ ! -d \"\$1\" ]; then install -d -m 0755 -o peermesh -g peermesh \"\$1\"; fi' sh '$REMOTE_PATH'"

  RSYNC_RSH="ssh"

  if [ -n "$SSH_PORT" ]; then
    RSYNC_RSH="ssh -p $SSH_PORT"
  fi

  set -- rsync -az --human-readable --itemize-changes \
    --chown=peermesh:peermesh \
    --chmod=go-w \
    --rsync-path="$REMOTE_RSYNC" \
    --include '/.env.example' \
    --exclude '.env' \
    --exclude '.env.*' \
    --exclude 'config/' \
    --exclude 'data/' \
    --exclude 'secrets/' \
    --exclude 'backups/' \
    --exclude 'backups_2/' \
    --exclude 'export/' \
    --exclude 'logs/' \
    --exclude 'log/' \
    --exclude '*.log' \
    --exclude '.cache/' \
    --exclude 'cache/' \
    --exclude 'tmp/' \
    --exclude 'coverage/' \
    --exclude 'node_modules/' \
    --exclude '*.sqlite' \
    --exclude '*.sqlite-shm' \
    --exclude '*.sqlite-wal' \
    --exclude '.git/' \
    --exclude '.private/' \
    --exclude 'deploy.sh' \
    -e "$RSYNC_RSH"

  if [ "$DELETE" -eq 1 ]; then
    set -- "$@" --delete
  fi

  info "Synchronizing standalone package"

  "$@" "$PACKAGE_DIR/" "$REMOTE_HOST:$REMOTE_PATH/"

  echo "[DEPLOY PASS] Standalone package synchronized"
fi

if [ "$APPLY" -eq 1 ]; then
  info "Running production setup"

  if [ "$REMOTE_STATE" = "install" ]; then
    ssh_terminal \
      "${ROOT_PREFIX}sh '$REMOTE_PATH/tools/setup-production.sh'"
  else
    ssh_run \
      "${ROOT_PREFIX}sh '$REMOTE_PATH/tools/setup-production.sh'"
  fi
fi

# Optional additional operator-configured health check.
if [ "$HEALTH_CHECK" -eq 1 ] &&
   [ -n "$HEALTHCHECK_CMD" ]; then
  info "Running additional health check"

  ssh_run "cd '$REMOTE_PATH' && $HEALTHCHECK_CMD"
fi

echo "[DEPLOY PASS] Deployment operation completed"
