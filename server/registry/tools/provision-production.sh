#!/bin/sh
set -eu

REGISTRY_DIR="$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)"
ENV_TEMPLATE="$REGISTRY_DIR/.env.example"
ENV_FILE="$REGISTRY_DIR/.env"
DATA_DIR="$REGISTRY_DIR/data"
CONFIG_DIR="$REGISTRY_DIR/config"

SECRETS_PARENT="/opt/peermesh"
SECRETS_DIR="$SECRETS_PARENT/secrets"
CREDENTIAL_FILE="$SECRETS_DIR/registry-admin-credentials.json"

RUNTIME_UID=20001
RUNTIME_GID=20001

fail() {
  echo "[PROVISION FAIL] $*" >&2
  exit 1
}

pass() {
  echo "[PROVISION PASS] $*"
}

[ "$(id -u)" -eq 0 ] || fail "Run as root"
OP_UID="$(id -u peermesh)" || fail "Missing Registry operator"
OP_GID="$(id -g peermesh)"
OP_OWNER="$OP_UID:$OP_GID"

# Reject symlinked path components, including parent directories.
check_path_parents() {
  path="$1"

  case "$path" in
    /*) ;;
    *) fail "Expected absolute path: $path" ;;
  esac

  current=""
  remaining="${path#/}"

  old_ifs="$IFS"
  IFS="/"

  for component in $remaining; do
    [ -n "$component" ] || continue
    current="$current/$component"

    [ ! -L "$current" ] ||
      fail "Symlinked path component: $current"
  done

  IFS="$old_ifs"
}

check_directory() {
  target="$1"
  expected_owner="$2"
  expected_mode="$3"

  [ -d "$target" ] ||
    fail "Expected directory: $target"

  owner="$(stat -c '%u:%g' "$target")"
  mode="$(stat -c '%a' "$target")"

  [ "$owner" = "$expected_owner" ] ||
    fail "Ownership mismatch: $target ($owner)"

  [ "$mode" = "$expected_mode" ] ||
    fail "Permissions mismatch: $target ($mode)"
}

check_file() {
  target="$1"
  expected_owner="$2"
  expected_mode="$3"

  [ -f "$target" ] ||
    fail "Expected regular file: $target"

  owner="$(stat -c '%u:%g' "$target")"
  mode="$(stat -c '%a' "$target")"
  links="$(stat -c '%h' "$target")"

  [ "$owner" = "$expected_owner" ] ||
    fail "Ownership mismatch: $target ($owner)"

  [ "$mode" = "$expected_mode" ] ||
    fail "Permissions mismatch: $target ($mode)"

  [ "$links" = "1" ] ||
    fail "Unexpected hard-link count: $target ($links)"
}

# ==========================================================
# PHASE 1: PRE-VALIDATION
# ==========================================================

check_path_parents "$REGISTRY_DIR"
check_path_parents "$ENV_TEMPLATE"
check_path_parents "$ENV_FILE"
check_path_parents "$DATA_DIR"
check_path_parents "$CONFIG_DIR"
check_path_parents "$SECRETS_PARENT"
check_path_parents "$SECRETS_DIR"
check_path_parents "$CREDENTIAL_FILE"

[ -f "$ENV_TEMPLATE" ] ||
  fail "Missing .env.example"

[ -d "$REGISTRY_DIR" ] ||
  fail "Registry directory is invalid"

[ -d /opt ] ||
  fail "Missing /opt"

if [ -e "$SECRETS_PARENT" ]; then
  [ -d "$SECRETS_PARENT" ] ||
    fail "Secrets parent is not a directory"
else
  fail "Missing /opt/peermesh; provision parent separately"
fi

if [ -e "$DATA_DIR" ]; then
  check_directory "$DATA_DIR" \
    "$RUNTIME_UID:$RUNTIME_GID" 700
fi

if [ -e "$CONFIG_DIR" ]; then
  check_directory "$CONFIG_DIR" "$OP_OWNER" 755
fi

if [ -e "$SECRETS_DIR" ]; then
  check_directory "$SECRETS_DIR" "0:0" 700
fi

if [ -e "$ENV_FILE" ]; then
  check_file "$ENV_FILE" "$OP_OWNER" 600
fi

if [ -e "$CREDENTIAL_FILE" ]; then
  [ -f "$CREDENTIAL_FILE" ] ||
    fail "Credentials must be a regular file"

  owner="$(stat -c '%u:%g' "$CREDENTIAL_FILE")"
  mode="$(stat -c '%a' "$CREDENTIAL_FILE")"
  links="$(stat -c '%h' "$CREDENTIAL_FILE")"

  [ "$links" = "1" ] ||
    fail "Credentials must have exactly one hard link"

  if [ "$owner" = "0:0" ] && [ "$mode" = "600" ]; then
    pass "Credentials pending finalize"
  elif [ "$owner" = "$RUNTIME_UID:$RUNTIME_GID" ] &&
       [ "$mode" = "400" ]; then
    pass "Credentials already finalized"
  else
    fail "Credentials ownership or permissions mismatch"
  fi
fi

pass "Pre-validation complete"

# ==========================================================
# PHASE 2: CREATE MISSING RESOURCES
# ==========================================================

if [ ! -e "$DATA_DIR" ]; then
  install -d -m 0700 \
    -o "$RUNTIME_UID" -g "$RUNTIME_GID" \
    "$DATA_DIR"
  pass "data/ created"
fi

if [ ! -e "$CONFIG_DIR" ]; then
  install -d -m 0755 -o "$OP_UID" -g "$OP_GID" "$CONFIG_DIR"
  pass "config/ created"
fi

if [ ! -e "$SECRETS_DIR" ]; then
  install -d -m 0700 -o 0 -g 0 "$SECRETS_DIR"
  pass "Secrets directory created"
fi

if [ ! -e "$ENV_FILE" ]; then
  (
    umask 077
    set -C
    cat "$ENV_TEMPLATE" > "$ENV_FILE"
  ) || fail "Unable to create .env"

  chmod 0600 "$ENV_FILE"
  chown "$OP_OWNER" "$ENV_FILE"
  pass ".env created"
fi

# ==========================================================
# PHASE 3: POST-VALIDATION
# ==========================================================

check_directory "$DATA_DIR" \
  "$RUNTIME_UID:$RUNTIME_GID" 700

check_directory "$CONFIG_DIR" "$OP_OWNER" 755
check_directory "$SECRETS_DIR" "0:0" 700
check_file "$ENV_FILE" "$OP_OWNER" 600

echo
pass "Filesystem preparation complete"

if [ ! -e "$CREDENTIAL_FILE" ]; then
  echo "[PROVISION NEXT] Bootstrap Admin credentials"
else
  echo "[PROVISION NEXT] Verify/finalize Admin credentials"
fi

echo "[PROVISION NEXT] Configure production secrets in .env"
echo "[PROVISION NEXT] Run production preflight before startup"
