#!/usr/bin/env bash
# Developer-side deployment. Never synchronize directly onto a live Relay.
set -euo pipefail
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)"
HELPER="$ROOT/tools/remote-deployment.sh"
ENV_FILE="$ROOT/../.env.dev"
fail() { printf '[DEPLOY FAIL] %s\n' "$*" >&2; exit 1; }
usage() {
  cat <<'USAGE'
Usage: bash deploy.sh [--dry-run|--inspect] [--apply] [--health-check]
                      [--operator USER] [--port PORT] [--remote PATH]
                      [user@host[:/absolute/path]]
Default: package, stage over SSH/rsync, setup or update, verify health.
--dry-run: read-only remote validation, no upload or startup.
--inspect: read-only remote installation inventory (including legacy).
--operator: existing non-root Docker operator; required for fresh root login.
Defaults: RELAY_DEPLOY_{USER,HOST,PORT,PATH,OPERATOR} in server/.env.dev.
--health-check: compatibility flag; health/readiness are always checked.
Legacy and pending installations block deployment; no adoption workflow is supported.
USAGE
}
read_env() {
  [[ -f "$ENV_FILE" ]] || return 0
  awk -v key="$1" 'index($0,key "=")==1 {v=substr($0,length(key)+2); sub(/^[[:space:]]+/,"",v); sub(/[[:space:]]+$/,"",v); if(v ~ /^".*"$/ || v ~ /^\047.*\047$/) v=substr(v,2,length(v)-2); print v; exit}' "$ENV_FILE"
}
mode=apply; target=; dest=; port=; operator=
while (($#)); do
  case "$1" in
    --help|-h) usage; exit 0;;
    --dry-run|--inspect) [[ $mode == apply ]] || fail 'Conflicting modes'; mode=${1#--};;
    --apply|--health-check) :;;
    --adopt) fail 'Legacy adoption is not supported; use --inspect for read-only inventory';;
    --operator|--port|--remote)
      flag=$1; shift; (($#)) || fail "Missing value: $flag"
      case "$flag" in --operator) operator=$1;; --port) port=$1;; --remote) dest=$1;; esac;;
    --delete|--sync-only|--apply-only|--post-sync-cmd|--healthcheck-cmd) fail 'Unsupported mode: use the staged full deployment or read-only inspection';;
    -*) fail "Unknown option: $1";;
    *) [[ -z $target ]] || fail 'Multiple targets'; target=$1;;
  esac
  shift
done
if [[ -z $target ]]; then
  host=$(read_env RELAY_DEPLOY_HOST); user=$(read_env RELAY_DEPLOY_USER)
  [[ -n $host ]] || fail 'Missing SSH host'
  target=${user:+$user@}$host
  port=${port:-$(read_env RELAY_DEPLOY_PORT)}
  dest=${dest:-$(read_env RELAY_DEPLOY_PATH)}
fi
operator=${operator:-$(read_env RELAY_DEPLOY_OPERATOR)}
if [[ $target == *:* ]]; then
  [[ -z $dest ]] || fail 'Use either host:path or --remote'
  dest=${target#*:}; target=${target%%:*}
fi
[[ $target =~ ^([a-zA-Z0-9_][a-zA-Z0-9_.-]*@)?[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]] || fail 'Unsafe SSH target'
[[ -z $port || ( $port =~ ^[1-9][0-9]{0,4}$ && $port -le 65535 ) ]] || fail 'Invalid SSH port'
[[ -z $operator || $operator =~ ^[a-zA-Z_][a-zA-Z0-9_-]*$ ]] || fail 'Invalid operator'
dest=${dest%/}
[[ $dest =~ ^/[a-zA-Z0-9_.-]+(/[a-zA-Z0-9_.-]+)+$ && /$dest/ != */../* && /$dest/ != */./* ]] || fail 'Unsafe or missing absolute remote path'
[[ -f $HELPER ]] || fail 'Missing remote deployment helper'
command -v ssh >/dev/null || fail 'Missing ssh'
ssh_args=(); rsh=ssh
if [[ -n $port ]]; then ssh_args+=(-p "$port"); rsh="ssh -p $port"; fi
remote() { ssh -T "${ssh_args[@]}" "$target" "$@"; }
uid=$(remote 'id -u')
[[ $uid =~ ^[0-9]+$ ]] || fail 'Cannot determine remote UID'
prefix=; rsync_path=rsync
if [[ $uid != 0 ]]; then
  remote 'sudo -n true' || fail 'Root or non-interactive sudo required'
  prefix='sudo -n '; rsync_path='sudo -n rsync'
  if [[ -z $operator ]]; then operator=$(remote 'id -un'); fi
fi
[[ -z $operator || $operator =~ ^[a-zA-Z_][a-zA-Z0-9_-]*$ ]] || fail 'Invalid operator'
# All interpolated arguments above are restricted to shell-safe characters.
# Explicit inventory can report limited legacy permission drift. The normal
# deployment and dry-run paths must still pass strict validation.
remote_action=inspect
if [[ $mode == inspect ]]; then remote_action=inventory; fi
state=$(remote "${prefix}bash -s -- $remote_action '$dest' '$operator'" < "$HELPER")
printf '[DEPLOY] Remote state: %s\n' "$state"
case "$state" in fresh|ready|legacy|pending) ;; *) fail 'Unknown remote state';; esac
if [[ $mode == inspect || $mode == dry-run ]]; then
  printf '[DEPLOY] Read-only inspection complete; no remote files changed\n'
  if [[ $state == legacy || $state == pending ]]; then printf '[DEPLOY] Full deployment is blocked for this state\n'; fi
  exit 0
fi
[[ $state == fresh || $state == ready ]] || fail 'Legacy/pending installation requires separate review; no files changed'
if [[ $state == fresh ]]; then
  [[ -t 0 && -t 1 ]] || fail 'Fresh install requires an interactive terminal'
  [[ -n $operator ]] || fail 'Specify --operator for fresh installation'
fi
command -v rsync >/dev/null || fail 'Missing rsync'
work=$(mktemp -d); stage=
cleanup() {
  local status=$?
  trap - EXIT
  if [[ -n $stage ]]; then
    remote "${prefix}bash -s -- cleanup '$stage'" < "$HELPER" || printf '[DEPLOY WARN] Staging cleanup failed: %s\n' "$stage" >&2
  fi
  rm -rf -- "$work"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
"$ROOT/tools/package-standalone.sh" "$work/package"
cp -- "$HELPER" "$work/remote-deployment.sh"
stage=$(remote "${prefix}bash -s -- stage" < "$HELPER")
if [[ ! $stage =~ ^/var/tmp/peermesh-relay-release\.[a-zA-Z0-9]{8}$ ]]; then stage=; fail 'Invalid remote stage'; fi
# Only the temporary, root-owned stage is an rsync destination.
rsync -rt --chmod=go-w --rsync-path="$rsync_path" -e "$rsh" "$work/" "$target:$stage/"
cmd="${prefix}bash '$stage/remote-deployment.sh' apply '$dest' '$operator' '$stage' '$state'"
if [[ $state == fresh ]]; then
  ssh -t "${ssh_args[@]}" "$target" "$cmd"
else
  remote "$cmd"
fi
printf '[DEPLOY PASS] Deployment completed\n'
