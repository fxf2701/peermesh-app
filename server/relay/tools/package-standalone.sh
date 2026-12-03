#!/bin/sh
set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)"
RELAY_DIR="$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd -P)"
SERVER_DIR="$(CDPATH= cd -- "$RELAY_DIR/.." && pwd -P)"
MANIFEST="$SCRIPT_DIR/standalone-files.txt"

fail() { printf '[PACKAGE FAIL] %s\n' "$*" >&2; exit 1; }
[ "$#" -eq 1 ] || fail "Usage: $0 /absolute/output/directory"
case "$1" in /*) ;; *) fail 'Output directory must be absolute' ;; esac
[ ! -e "$1" ] && [ ! -L "$1" ] || fail 'Output already exists'
OUTPUT_DIR="$(realpath -m -- "$1")"
case "$OUTPUT_DIR/" in
  "$SERVER_DIR/"*) fail 'Output must be outside the server source tree' ;;
esac
[ ! -e "$OUTPUT_DIR" ] && [ ! -L "$OUTPUT_DIR" ] || fail 'Output already exists'
[ -d "$(dirname -- "$OUTPUT_DIR")" ] || fail 'Output parent directory must exist'
[ -f "$MANIFEST" ] || fail 'Missing standalone file manifest'

# Build in a private staging directory. Publish only after every check passes.
STAGE="$(mktemp -d -- "$(dirname -- "$OUTPUT_DIR")/.relay-package.XXXXXXXX")"
trap 'rm -rf -- "$STAGE"' EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

copy_file() {
  src="$1"
  dest="$2"
  [ -f "$src" ] && [ ! -L "$src" ] || fail "Missing or unsafe source: $src"
  [ "$(realpath -- "$src")" = "$src" ] || fail "Symlink in source path: $src"
  mkdir -p -- "$(dirname -- "$dest")"
  cp -p -- "$src" "$dest"
}

while IFS= read -r file || [ -n "$file" ]; do
  case "$file" in ''|\#*) continue ;; esac
  case "$file" in
    /*|*[!a-zA-Z0-9_./-]*|../*|*/../*|*/..|./*|*/./*|*//*|*/) fail "Unsafe manifest path: $file" ;;
  esac
  [ ! -e "$STAGE/$file" ] || fail "Duplicate manifest entry: $file"
  copy_file "$RELAY_DIR/$file" "$STAGE/$file"
done < "$MANIFEST"

for module in admin-credential-tools admin-password-policy; do
  copy_file "$SERVER_DIR/$module.js" "$STAGE/shared/$module.js"
done

# Rewrite only package copies. Refuse unexpected source layouts instead of
# silently producing scripts that cannot resolve their shared dependency.
for script in bootstrap-dev-admin.js set-admin-password.js recover-admin-password.js; do
  file="$STAGE/scripts/$script"
  [ "$(grep -oF 'require("../../admin-credential-tools")' "$file" | wc -l | tr -d ' ')" = 1 ] || fail "Unexpected shared import: $script"
  sed -i 's|require("../../admin-credential-tools")|require("../shared/admin-credential-tools")|' "$file"
  grep -Fq 'require("../shared/admin-credential-tools")' "$file" || fail "Shared import rewrite failed: $script"
  printf '[PASS] Shared dependency: %s\n' "$script"
done
# The dev Dockerfile still uses its original context; only the standalone
# Dockerfile gets the extra COPY instruction.
[ "$(grep -xc 'COPY scripts ./scripts' "$STAGE/Dockerfile")" = 1 ] || fail 'Unexpected Dockerfile layout'
if grep -Eq '^COPY[[:space:]]+shared([/[:space:]]|$)' "$STAGE/Dockerfile"; then
  fail 'Dockerfile already declares a shared COPY; review packager'
fi
sed -i '/^COPY scripts \.\/scripts$/a COPY shared ./shared' "$STAGE/Dockerfile"
grep -Fxq 'COPY shared ./shared' "$STAGE/Dockerfile" || fail 'Shared Docker COPY missing'
# Production image only: the development Dockerfile and its two Relay
# instances retain their existing identity and filesystem behavior.
[ "$(grep -Fxc 'ENTRYPOINT ["./docker-entrypoint.sh"]' "$STAGE/Dockerfile")" = 1 ] || fail 'Unexpected Dockerfile entrypoint'
if grep -Eq '^USER[[:space:]]' "$STAGE/Dockerfile"; then fail 'Unexpected Dockerfile USER'; fi
sed -i '/^ENTRYPOINT /i RUN addgroup -g 20002 relay \&\& adduser -D -u 20002 -G relay relay\nENV HOME=/home/relay\nUSER 20002:20002' "$STAGE/Dockerfile"
grep -Fxq 'USER 20002:20002' "$STAGE/Dockerfile" || fail 'Production runtime USER missing'

# The package is not an installation yet. The installation marker, runtime
# configuration, and credentials must be created by setup (RI-02).
# GNU mv -T -n will not replace an existing destination, even in a race.
mv -T -n -- "$STAGE" "$OUTPUT_DIR"
[ ! -d "$STAGE" ] || fail 'Output appeared while packaging; not overwritten'
printf '[PASS] Standalone Relay package created: %s\n' "$OUTPUT_DIR"
