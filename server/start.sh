#!/bin/sh
set -eu

ROOT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
ENV_FILE="$ROOT_DIR/server/.env.dev"
COMPOSE_FILE="$ROOT_DIR/server/docker-compose.dev.yml"

# Compose defaults to "server" because the Compose file is under server/.
# An explicit project name must be accompanied by isolated container names.
PROJECT_NAME="${COMPOSE_PROJECT_NAME:-server}"

if [ "$PROJECT_NAME" != "server" ]; then
  case "$PROJECT_NAME" in
    *[!a-zA-Z0-9_-]*|"")
      echo "Invalid COMPOSE_PROJECT_NAME" >&2
      exit 1
      ;;
  esac

  for variable in \
    REGISTRY_CONTAINER_NAME RELAY_1_CONTAINER_NAME RELAY_2_CONTAINER_NAME \
    POSTGRES_1_CONTAINER_NAME POSTGRES_2_CONTAINER_NAME \
    REDIS_1_CONTAINER_NAME REDIS_2_CONTAINER_NAME \
    PROMETHEUS_CONTAINER_NAME GRAFANA_CONTAINER_NAME BACKUP_CONTAINER_NAME
  do
    eval "value=\${$variable:-}"
    case "$value" in
      "$PROJECT_NAME"-*) ;;
      *)
        echo "Missing isolated container name: $variable" >&2
        exit 1
        ;;
    esac
  done
fi

if [ ! -f "$ENV_FILE" ]; then
  echo "Missing required development environment file: $ENV_FILE" >&2
  exit 1
fi

DEV_UID="${DEV_UID:-$(id -u)}"
DEV_GID="${DEV_GID:-$(id -g)}"
export DEV_UID DEV_GID

cd "$ROOT_DIR"


BUILD_FLAG=""
PROFILES_LIST="multi"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --build)
      BUILD_FLAG="--build"
      ;;
    --profiles)
      shift
      [ "$#" -gt 0 ] || {
        echo "--profiles requires a value" >&2
        exit 1
      }
      PROFILES_LIST="$1"
      ;;
    --help|-h)
      echo "Usage: server/start.sh [--build] [--profiles multi,metrics]"
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
  shift
done

set -- docker compose \
  --project-name "$PROJECT_NAME" \
  --env-file "$ENV_FILE" \
  -f "$COMPOSE_FILE"

OLD_IFS="$IFS"
IFS=","
for profile in $PROFILES_LIST; do
  profile="$(printf '%s' "$profile" | xargs)"
  [ -n "$profile" ] && set -- "$@" --profile "$profile"
done
IFS="$OLD_IFS"

set -- "$@" up
[ -z "$BUILD_FLAG" ] || set -- "$@" "$BUILD_FLAG"
set -- "$@" -d

exec "$@"
