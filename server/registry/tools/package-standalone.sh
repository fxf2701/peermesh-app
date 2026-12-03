#!/bin/sh
set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname "$0")" && pwd)"
REGISTRY_DIR="$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)"
SERVER_DIR="$(CDPATH= cd -- "$REGISTRY_DIR/.." && pwd)"

if [ "$#" -ne 1 ]; then
  echo "Usage: $0 /absolute/output/directory" >&2
  exit 1
fi

OUTPUT_DIR="$1"

case "$OUTPUT_DIR" in
  /*) ;;
  *)
    echo "Output directory must be absolute" >&2
    exit 1
    ;;
esac

command -v rsync >/dev/null 2>&1 || {
  echo "rsync is required" >&2
  exit 1
}

OUTPUT_DIR="$(realpath -m "$OUTPUT_DIR")"
REGISTRY_DIR="$(realpath "$REGISTRY_DIR")"

case "$OUTPUT_DIR/" in
  "$REGISTRY_DIR/"*|"$SERVER_DIR/"*)
    echo "Output must be outside the server source tree" >&2
    exit 1
    ;;
esac

if [ -e "$OUTPUT_DIR" ] || [ -L "$OUTPUT_DIR" ]; then
  echo "Output directory already exists: $OUTPUT_DIR" >&2
  exit 1
fi

mkdir -m 700 "$OUTPUT_DIR"

rsync -a \
  --include '/.env.example' \
  --exclude '.env' \
  --exclude '.env.*' \
  --exclude 'config/' \
  --exclude 'data/' \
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
  --exclude 'deploy.sh' \
  "$REGISTRY_DIR/" "$OUTPUT_DIR/"

mkdir -p "$OUTPUT_DIR/shared"

cp "$SERVER_DIR/admin-credential-tools.js" \
  "$OUTPUT_DIR/shared/admin-credential-tools.js"

cp "$SERVER_DIR/admin-password-policy.js" \
  "$OUTPUT_DIR/shared/admin-password-policy.js"

# Rewrite shared dependencies only inside the standalone package.
node - "$OUTPUT_DIR" <<'NODE'
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");

const root = process.argv[2];

const dependencies = [
  ["bootstrap-production-admin.js", "admin-credential-tools"],
  ["reset-admin-password.js", "admin-credential-tools"],
  ["recover-admin-password.js", "admin-credential-tools"],
  ["hash-admin-password.js", "admin-password-policy"],
  ["bootstrap-dev-admin.js", "admin-password-policy"]
];

for (const [script, dependency] of dependencies) {
  const file = path.join(root, "scripts", script);
  const source = fs.readFileSync(file, "utf8");

  const oldImport = `require("../../${dependency}")`;
  const newImport = `require("../shared/${dependency}")`;

  if (source.split(oldImport).length !== 2) {
    throw new Error(
      `Unexpected dependency layout: ${script}`
    );
  }

  fs.writeFileSync(
    file,
    source.replace(oldImport, newImport)
  );

  const resolved = createRequire(file).resolve(
    `../shared/${dependency}`
  );

  const expected = path.join(
    root, "shared", `${dependency}.js`
  );

  if (
    fs.realpathSync(resolved) !==
    fs.realpathSync(expected)
  ) {
    throw new Error(
      `Unexpected dependency resolution: ${script}`
    );
  }

  console.log(`[PASS] Shared dependency: ${script}`);
}
NODE

echo "[PASS] Standalone Registry package created: $OUTPUT_DIR"
