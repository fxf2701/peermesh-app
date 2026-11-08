#!/usr/bin/env bash
set -euo pipefail
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js required for secure interactive password reset." >&2
  exit 1
fi
exec node "${script_dir}/set-admin-password.js" "$@"
