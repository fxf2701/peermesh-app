#!/bin/sh
set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname "$0")" && pwd)"
ENV_FILE="$SCRIPT_DIR/.env"
BUILD_FLAG=""
WAIT=0
PROFILES_LIST=""

print_usage() {
  cat >&2 <<'USAGE'
Usage: server/relay/start.sh [--build] [--wait] [--profiles profile1,profile2]

Starts the standalone Relay production stack using:
  - server/relay/docker-compose.yml
  - server/relay/.env

Examples:
  server/relay/start.sh
  server/relay/start.sh --build
  server/relay/start.sh --profiles backup,metrics
USAGE
}

while [ $# -gt 0 ]; do
  case "$1" in
    --build)
      BUILD_FLAG="--build"
      ;;
    --wait)
      WAIT=1
      ;;
    --profiles)
      shift
      if [ -z "${1:-}" ]; then
        echo "--profiles requires a comma-separated list" >&2
        exit 1
      fi
      PROFILES_LIST="$1"
      ;;
    --help|-h)
      print_usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      print_usage >&2
      exit 1
      ;;
  esac
  shift
done

PREFLIGHT="$SCRIPT_DIR/scripts/production-preflight.sh"
[ -f "$PREFLIGHT" ] || { echo '[RELAY] Missing production preflight script.' >&2; exit 1; }
sh "$PREFLIGHT"

set -- docker compose --project-directory "$SCRIPT_DIR" -f "$SCRIPT_DIR/docker-compose.yml" --env-file "$ENV_FILE"
if [ -n "$PROFILES_LIST" ]; then
  OLD_IFS="$IFS"; IFS=","; set -f
  for profile in $PROFILES_LIST; do
    case "$profile" in backup|metrics) set -- "$@" --profile "$profile";; *) echo 'Unsupported production profile' >&2; exit 1;; esac
  done
  set +f; IFS="$OLD_IFS"
fi
set -- "$@" up
[ -z "$BUILD_FLAG" ] || set -- "$@" "$BUILD_FLAG"
if [ "$WAIT" = 1 ]; then
  set -- "$@" --wait --wait-timeout 240
else
  set -- "$@" -d
fi
exec "$@"
