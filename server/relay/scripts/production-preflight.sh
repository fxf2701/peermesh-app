#!/bin/sh
set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname "$0")" && pwd)"
RELAY_DIR="$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)"

SECRETS_DIR="$RELAY_DIR/secrets/relay"
AUTH_FILE="$SECRETS_DIR/admin_auth.json"
VALIDATOR="$SCRIPT_DIR/check-admin-credentials.js"
ENV_FILE="$RELAY_DIR/.env"
EXPECTED_AUTH_FILE="/app/admin-secrets/admin_auth.json"

fail() {
  printf '[RELAY PREFLIGHT] FAIL: %s\n' "$1" >&2
  printf '[RELAY PREFLIGHT] Relay was not started.\n' >&2
  exit 1
}

if [ ! -f "$ENV_FILE" ]; then
  fail "Missing .env. Owner must configure Relay before startup."
fi

configured_auth_file="$(
  sed -n 's/^[[:space:]]*ADMIN_AUTH_FILE[[:space:]]*=[[:space:]]*//p' "$ENV_FILE" |
    tail -n 1 |
    tr -d '\r'
)"

case "$configured_auth_file" in
  "$EXPECTED_AUTH_FILE")
    echo "[RELAY PREFLIGHT] Admin credentials path: PASS"
    ;;
  *)
    fail "ADMIN_AUTH_FILE must be $EXPECTED_AUTH_FILE"
    ;;
esac

if [ -L "$SECRETS_DIR" ] || [ ! -d "$SECRETS_DIR" ]; then
  cat >&2 <<EOF
[RELAY PREFLIGHT] Admin secrets directory is missing or unsafe.

Expected:
  $SECRETS_DIR

Owner action:
  1. Create the directory with restricted permissions.
  2. Initialize or migrate Admin credentials.
  3. Run ./start.sh again.

Do not overwrite existing Production credentials.
EOF
  exit 1
fi

if [ -L "$AUTH_FILE" ] || [ ! -f "$AUTH_FILE" ]; then
  cat >&2 <<EOF
[RELAY PREFLIGHT] Admin credentials file is missing or unsafe.

Expected:
  $AUTH_FILE

For a new installation, run the interactive bootstrap CLI.
For an existing installation, migrate the current credentials
after making a backup.

Do not create a second Admin account unintentionally.
EOF
  exit 1
fi

[ -r "$AUTH_FILE" ] || fail "Credentials file is not readable."
[ -w "$SECRETS_DIR" ] || fail "Secrets directory is not writable."

command -v docker >/dev/null 2>&1 ||
  fail "Docker is not installed."

docker info >/dev/null 2>&1 ||
  fail "Docker daemon is unavailable."

docker run --rm \
  --pull=never \
  --network none \
  --read-only \
  --mount "type=bind,src=$SECRETS_DIR,dst=/credentials,readonly" \
  --mount "type=bind,src=$VALIDATOR,dst=/validator.js,readonly" \
  --entrypoint node \
  node:20-alpine \
  /validator.js /credentials/admin_auth.json ||
  fail "Credentials validation failed."

echo "[RELAY PREFLIGHT] PASS"
