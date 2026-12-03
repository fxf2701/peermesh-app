#!/bin/sh
set -eu

TEST_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)"
RELAY_DIR="$(CDPATH= cd -- "$TEST_DIR/.." && pwd -P)"
SERVER_DIR="$(CDPATH= cd -- "$RELAY_DIR/.." && pwd -P)"
TMP="$(mktemp -d)"
trap 'rm -rf -- "$TMP"' EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM
FIXTURE="$TMP/server/relay"
OUT="$TMP/package"
MANIFEST="$RELAY_DIR/tools/standalone-files.txt"

fail() { printf '[FAIL] %s\n' "$*" >&2; exit 1; }
pass() { printf '[PASS] %s\n' "$*"; }
expect_failure() {
  if "$@" > "$TMP/expected-failure.log" 2>&1; then
    fail "Expected failure: $*"
  fi
}

# Construct a fixture from release files only; never copy real credentials.
mkdir -p "$FIXTURE/tools"
cp -p "$RELAY_DIR/tools/package-standalone.sh" "$MANIFEST" "$FIXTURE/tools/"
while IFS= read -r file || [ -n "$file" ]; do
  case "$file" in ''|\#*) continue ;; esac
  mkdir -p "$FIXTURE/$(dirname "$file")"
  cp -p "$RELAY_DIR/$file" "$FIXTURE/$file"
done < "$MANIFEST"
for module in admin-credential-tools admin-password-policy; do
  cp -p "$SERVER_DIR/$module.js" "$TMP/server/$module.js"
done
# Simulate files which were observed in the original working-tree archive.
for file in .env .env.dev env.example config/admin_auth.json config/admin_auth_2.json config/admin_auth.json.bak config/config.json secrets/relay/admin_auth.json data/audit.log data_2/audit.log backups/sample.dump backups_2/alerts.log logs/sample.log node_modules/pkg/index.js src/local.key scripts/local.env tools/local.sh .peermesh-relay-root deploy.sh; do
  mkdir -p "$FIXTURE/$(dirname "$file")"
  printf 'SYNTHETIC_NON_RELEASE_FILE\n' > "$FIXTURE/$file"
done

# Restrict PATH to shell/coreutils: no Node.js, npm, Docker or git.
mkdir "$TMP/bin"
for command in dirname realpath mktemp rm mkdir cp grep wc tr sed mv; do
  ln -s "$(command -v "$command")" "$TMP/bin/$command"
done
PACKAGER="$FIXTURE/tools/package-standalone.sh"
PATH="$TMP/bin" "$PACKAGER" "$OUT"
pass 'Packaging succeeds without Node.js, npm, Docker or git'

# Compare the exact file set (no unexpected files or missing manifest entries).
{
  sed '/^#/d; /^$/d' "$MANIFEST"
  printf '%s\n' shared/admin-credential-tools.js shared/admin-password-policy.js
} | LC_ALL=C sort > "$TMP/expected"
(cd "$OUT" && find . -type f -printf '%P\n' | LC_ALL=C sort) > "$TMP/actual"
cmp "$TMP/expected" "$TMP/actual" || fail 'Unexpected release file list'
[ -z "$(find "$OUT" -type l -print)" ] || fail 'Unexpected package symlink'
if grep -rq 'SYNTHETIC_NON_RELEASE_FILE' "$OUT"; then fail 'Runtime file leaked'; fi
pass 'Exact allowlist; synthetic runtime files and secrets excluded'

for file in bootstrap-dev-admin.js set-admin-password.js recover-admin-password.js; do
  grep -Fq 'require("../shared/admin-credential-tools")' "$OUT/scripts/$file" || fail "Package import: $file"
  grep -Fq 'require("../../admin-credential-tools")' "$FIXTURE/scripts/$file" || fail "Source changed: $file"
done
cmp "$TMP/server/admin-credential-tools.js" "$OUT/shared/admin-credential-tools.js"
cmp "$TMP/server/admin-password-policy.js" "$OUT/shared/admin-password-policy.js"
grep -Fxq 'COPY shared ./shared' "$OUT/Dockerfile" || fail 'Missing shared Docker COPY'
if grep -Fxq 'COPY shared ./shared' "$FIXTURE/Dockerfile"; then fail 'Source Dockerfile changed'; fi
grep -Fxq 'USER 20002:20002' "$OUT/Dockerfile" || fail 'Missing production UID/GID'
if grep -Eq '^USER[[:space:]]' "$FIXTURE/Dockerfile"; then fail 'Development runtime identity changed'; fi
for file in start.sh stop.sh docker-entrypoint.sh; do
  [ -x "$OUT/$file" ] || fail "Lost executable permission: $file"
done
pass 'Package-only import rewrites, Docker COPY and executable modes'

printf 'preserve\n' > "$OUT/existing.txt"
expect_failure "$PACKAGER" "$OUT"
grep -Fxq preserve "$OUT/existing.txt" || fail 'Existing destination overwritten'
expect_failure "$PACKAGER" "$FIXTURE/new-package"
[ ! -e "$FIXTURE/new-package" ] || fail 'Output created inside source tree'
expect_failure "$PACKAGER" relative-package
pass 'Existing output, source-tree output and relative paths rejected'

mv "$TMP/server/admin-password-policy.js" "$TMP/policy.saved"
expect_failure "$PACKAGER" "$TMP/missing-dependency"
[ ! -e "$TMP/missing-dependency" ] || fail 'Partial package published'
mv "$TMP/policy.saved" "$TMP/server/admin-password-policy.js"
mv "$FIXTURE/config/init.sql" "$TMP/init.saved"
ln -s "$TMP/init.saved" "$FIXTURE/config/init.sql"
expect_failure "$PACKAGER" "$TMP/symlink-source"
[ ! -e "$TMP/symlink-source" ] || fail 'Symlink package published'
rm "$FIXTURE/config/init.sql"
mv "$TMP/init.saved" "$FIXTURE/config/init.sql"
sed -i 's|require("../../admin-credential-tools")|require("unexpected")|' "$FIXTURE/scripts/set-admin-password.js"
expect_failure "$PACKAGER" "$TMP/import-drift"
[ ! -e "$TMP/import-drift" ] || fail 'Broken package published'
[ -z "$(find "$TMP" -maxdepth 1 -name '.relay-package.*' -print)" ] || fail 'Staging directory leaked'
pass 'Missing dependency, symlink and import drift fail closed; no partial output'

printf '[PASS] Standalone packaging regression suite\n'
