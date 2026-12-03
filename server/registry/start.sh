#!/bin/sh
set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname "$0")" && pwd)"
ENV_FILE="$SCRIPT_DIR/.env"
COMPOSE_FILE="$SCRIPT_DIR/docker-compose.yml"
PREFLIGHT_SCRIPT="$SCRIPT_DIR/scripts/production-preflight.js"

BUILD_FLAG=""
RECREATE_FLAG=""
UTILITY="$SCRIPT_DIR/tools/production-node.sh"

print_usage() {
  cat <<'USAGE'
Usage: server/registry/start.sh [--build] [--force-recreate]

Starts the standalone Registry production stack.

Production privilege model:
  - Host operator: peermesh (Docker access required)
  - Image build: deployment user root
  - Registry container runs as UID/GID 20001:20001
  - --help does not require root privileges

Before startup:
  - Requires Registry .env
  - Validates production configuration
  - Validates Admin credentials configuration
  - Validates read-only credentials mount
USAGE
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --build)
      BUILD_FLAG="--build"
      ;;
    --force-recreate)
      RECREATE_FLAG="--force-recreate"
      ;;
    --help|-h)
      print_usage
      exit 0
      ;;
    *)
      echo "[START FAIL] Unknown option: $1" >&2
      print_usage >&2
      exit 1
      ;;
  esac
  shift
done

if [ "$(id -un)" != peermesh ] && [ "$(id -u)" -ne 0 ]; then
  echo "[START FAIL] Run as Registry operator peermesh or root" >&2
  exit 1
fi

if [ ! -f "$ENV_FILE" ]; then
  echo "[START FAIL] Registry .env not found: $ENV_FILE" >&2
  exit 1
fi

if [ ! -f "$COMPOSE_FILE" ]; then
  echo "[START FAIL] Registry Compose file not found" >&2
  exit 1
fi

if [ ! -f "$PREFLIGHT_SCRIPT" ]; then
  echo "[START FAIL] Registry production preflight not found" >&2
  exit 1
fi

if [ ! -f "$UTILITY" ]; then
  echo "[START FAIL] Production Docker utility missing" >&2
  exit 1
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "[START FAIL] Docker is required" >&2
  exit 1
fi

echo "[START] Running Registry production preflight"

sh "$UTILITY" prepare
# Check Compose exit status before passing its JSON to the utility.
# Do not print this JSON: it contains production secrets.
COMPOSE_JSON="$(docker compose --env-file "$ENV_FILE" \
  -f "$COMPOSE_FILE" config --format json)"
printf '%s' "$COMPOSE_JSON" | sh "$UTILITY" preflight
unset COMPOSE_JSON

echo "[START] Production preflight passed"

if [ "$BUILD_FLAG" = "--build" ]; then
  if [ "$(id -u)" -ne 0 ]; then
    echo "[START FAIL] Image build requires deployment user root" >&2
    echo "[START HELP] Use deploy.sh from Development to rebuild" >&2
    exit 1
  fi

  echo "[START] Building Registry image"

  docker compose \
    --env-file "$ENV_FILE" \
    -f "$COMPOSE_FILE" \
    build registry
fi

echo "[START] Verifying Registry runtime credentials"

docker compose \
  --env-file "$ENV_FILE" \
  -f "$COMPOSE_FILE" \
  run --rm --no-deps \
  --entrypoint node \
  registry \
  -e '
    const fs = require("node:fs");

    const file = process.env.REGISTRY_ADMIN_CREDENTIALS_FILE;

    if (!file) {
      console.log("[RUNTIME PASS] Admin credentials use environment hash");
      process.exit(0);
    }

    try {
      const credential = JSON.parse(fs.readFileSync(file, "utf8"));

      if (
        !String(credential.username || "").trim() ||
        !String(credential.password_hash || "").trim()
      ) {
        throw new Error("Invalid credentials structure");
      }

      console.log("[RUNTIME PASS] Admin credentials readable");
    } catch {
      console.error("[RUNTIME FAIL] Admin credentials unreadable or invalid");
      process.exit(1);
    }
  '

echo "[START] Runtime credential verification passed"
echo "[START] Starting Registry"

exec docker compose \
  --env-file "$ENV_FILE" \
  -f "$COMPOSE_FILE" \
  up -d $RECREATE_FLAG
