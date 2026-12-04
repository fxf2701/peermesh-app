#!/usr/bin/env bash
# Developer-side helper sent over SSH. Not part of the standalone release.
set -euo pipefail
umask 077
fail() { printf '[REMOTE FAIL] %s\n' "$*" >&2; exit 1; }
info() { printf '[REMOTE] %s\n' "$*" >&2; }
[[ $(id -u) == 0 ]] || fail 'Root privileges required'
exists() { [[ -e $1 || -L $1 ]]; }
check_stage() {
  [[ $1 =~ ^/var/tmp/peermesh-relay-release\.[a-zA-Z0-9]{8}$ && -d $1 && ! -L $1 && $(realpath -- "$1") == "$1" && $(stat -c '%u' "$1") == 0 && ( $(stat -c '%a' "$1") == 700 || $(stat -c '%a' "$1") == 710 ) ]] || fail 'Invalid staging directory'
}
case "${1:-}" in
  stage) [[ $# == 1 ]] || fail 'Invalid arguments'; mktemp -d /var/tmp/peermesh-relay-release.XXXXXXXX; exit;;
  cleanup) [[ $# == 2 ]] || fail 'Invalid arguments'; check_stage "$2"; rm -rf -- "$2"; exit;;
  inspect|inventory) [[ $# == 3 ]] || fail 'Invalid arguments';;
  apply) [[ $# == 5 ]] || fail 'Invalid arguments';;
  *) fail 'Unknown action';;
esac
action=$1; dst=$2; operator=$3
[[ $dst =~ ^/[a-zA-Z0-9_.-]+(/[a-zA-Z0-9_.-]+)+$ && /$dst/ != */../* && /$dst/ != */./* ]] || fail 'Unsafe target path'
case "$dst/" in /etc/*|/usr/*|/bin/*|/sbin/*|/lib/*|/lib64/*|/proc/*|/sys/*|/dev/*|/run/*|/var/lib/*|/var/tmp/*|/tmp/*|/root/*|/opt/peermesh/|/opt/peermesh/server/|/opt/peermesh/secrets/*) fail 'Protected target path';; esac
# The destination's parent must already exist. Do not create arbitrary ancestors.
[[ -d $(dirname -- "$dst") && $(realpath -m -- "$dst") == "$dst" ]] || fail 'Missing parent or symlink in target path'
[[ -z $operator || $operator =~ ^[a-zA-Z_][a-zA-Z0-9_-]*$ ]] || fail 'Invalid operator'
for c in docker runuser stat realpath find flock; do command -v "$c" >/dev/null || fail "Missing dependency: $c"; done
# Do not inherit Compose project/file overrides from the SSH environment.
unset COMPOSE_PROJECT_NAME COMPOSE_FILE COMPOSE_PROFILES COMPOSE_ENV_FILES COMPOSE_DISABLE_ENV_FILE DOCKER_HOST DOCKER_CONTEXT
docker info >/dev/null; docker compose version >/dev/null
marker="$dst/.peermesh-relay-root"
state=fresh
if exists "$dst"; then
  [[ -d $dst && ! -L $dst ]] || fail 'Target is not a directory'
  if exists "$marker"; then
    [[ -f $marker && ! -L $marker && $(stat -c '%h:%a' "$marker") == 1:600 ]] || fail 'Unsafe installation marker'
    owner=$(stat -c '%u:%g' "$marker")
    case "$(cat "$marker")" in
      "peermesh-relay-v1 $owner ready") state=ready;;
      "peermesh-relay-v1 $owner pending") state=pending;;
      *) fail 'Unrecognized installation marker';;
    esac
    derived=$(id -nu "${owner%:*}") || fail 'Marker operator missing'
    [[ $(id -g "$derived") == "${owner#*:}" && ( -z $operator || $operator == "$derived" ) ]] || fail 'Operator differs from marker'
    operator=$derived
    [[ $(stat -c '%u:%g:%a' "$dst") == "$owner:750" ]] || fail 'Installation root metadata mismatch'
  elif [[ -n $(find "$dst" -mindepth 1 -maxdepth 1 -print -quit) ]]; then
    # Only inspect recognized legacy trees. Never adopt unknown directories.
    [[ -f $dst/docker-compose.yml && ! -L $dst/docker-compose.yml && -f $dst/package.json && ! -L $dst/package.json && -f $dst/.env && ! -L $dst/.env ]] || fail 'Nonempty target is not a recognized Relay installation'
    state=legacy
  fi
fi
op_uid=; op_gid=
if [[ -n $operator ]]; then
  op_uid=$(id -u "$operator"); op_gid=$(id -g "$operator")
  [[ $op_uid != 0 && $op_uid != 20002 ]] || fail 'Invalid operator UID'
  runuser -u "$operator" -- docker info >/dev/null || fail 'Operator cannot access Docker'
  runuser -u "$operator" -- docker compose version >/dev/null || fail 'Operator cannot use Compose'
fi
# Trust only root and the selected operator along the path. Legacy inspection
# may report a root-owned target without selecting an operator.
p=$dst
while :; do
  if exists "$p"; then
    [[ -d $p && ! -L $p ]] || fail "Unsafe directory: $p"
    read -r u g m < <(stat -c '%u %g %a' "$p")
    [[ $u == 0 || ( -n $op_uid && $u == "$op_uid" && $g == "$op_gid" ) ]] || fail "Untrusted directory owner: $p"
    if (( (8#$m & 0022) != 0 )); then
      # Only explicit read-only inventory of a recognized legacy tree may
      # report group-write drift on directories owned by the selected operator.
      # Never relax the owner, symlink or world-write checks, or apply/dry-run.
      if [[ $action == inventory && $state == legacy && -n $op_uid && $u == "$op_uid" && $g == "$op_gid" ]] && (( (8#$m & 0002) == 0 )); then
        info "WARNING: Group-writable legacy directory: $p (mode=$m); deployment requires remediation"
      else
        fail "Writable directory chain: $p"
      fi
    fi
  fi
  [[ $p == / ]] && break
  p=$(dirname -- "$p")
done
names=$(docker ps -a --format '{{.Names}}') || fail 'Cannot list containers'
volumes=$(docker volume ls --format '{{.Name}}') || fail 'Cannot list volumes'
if [[ $state == fresh ]]; then
  project=${dst##*/}
  [[ $project =~ ^[a-z0-9][a-z0-9_-]*$ ]] || fail 'Fresh target basename must be a valid Compose project name'
  for n in peermesh-relay peermesh-relay-postgres peermesh-relay-backup peermesh-relay-prometheus peermesh-relay-grafana; do
    if grep -Fxq "$n" <<< "$names"; then fail "Existing Relay container: $n"; fi
  done
  if grep -Fxq "${project}_pg_data" <<< "$volumes"; then fail 'Existing PostgreSQL volume for fresh project'; fi
  labeled=$(docker volume ls -q --filter label=com.docker.compose.volume=pg_data --filter "label=com.docker.compose.project=$project") || fail 'Cannot inspect volume labels'
  [[ -z $labeled ]] || fail 'Existing labeled PostgreSQL volume for fresh project'
fi
if [[ $state == legacy || $state == pending ]]; then
  info 'Adoption/resume blocked; read-only inventory follows (no credential values)'
  for f in . .env .peermesh-relay-root config secrets secrets/relay secrets/relay/admin_auth.json data backups logs docker-compose.yml; do
    if exists "$dst/$f"; then stat -c '%F %a %u:%g %n' -- "$dst/$f" >&2; fi
  done
  if [[ -f $dst/.env && ! -L $dst/.env ]]; then
    awk -F= '$1 ~ /^(PORT|RELAY_HOST_PORT|REGISTRY_HEARTBEAT_ENABLED|REGISTRY_FEDERATION_SESSIONS_ENABLED|REGISTRY_CLIENT_ACCESS_GRANTS_ENABLED|CLIENT_RELAY_SESSIONS_ENABLED|REQUEST_SIGNATURE_REQUIRED)$/ {if ($2 ~ /^[0-9]+$/ && length($2)<=5 && NF==2) print $1 "=" $2; else print $1 "=<not a simple numeric value>"}' "$dst/.env" >&2
  fi
  for n in peermesh-relay peermesh-relay-postgres peermesh-relay-backup peermesh-relay-prometheus peermesh-relay-grafana; do
    if grep -Fxq "$n" <<< "$names"; then
      docker inspect --format '{{.Name}} | project={{index .Config.Labels "com.docker.compose.project"}} | dir={{index .Config.Labels "com.docker.compose.project.working_dir"}} | service={{index .Config.Labels "com.docker.compose.service"}} | status={{.State.Status}} | user={{.Config.User}}' "$n" >&2
      docker inspect --format '{{range .Mounts}}{{printf "%s | %s | %s | rw=%t\n" .Type .Source .Destination .RW}}{{end}}' "$n" >&2
      docker inspect --format 'Published ports: {{json .HostConfig.PortBindings}}' "$n" >&2
      if [[ $n == peermesh-relay-postgres ]]; then
        volume=$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Name}}{{end}}{{end}}' "$n")
        if [[ -n $volume && $volume =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]]; then
          docker volume inspect --format '{{.Name}} | project={{index .Labels "com.docker.compose.project"}} | volume={{index .Labels "com.docker.compose.volume"}}' "$volume" >&2
        fi
      fi
    fi
  done
fi
if [[ $action == inspect || $action == inventory ]]; then printf '%s\n' "$state"; exit; fi
stage=$4; expected=$5
check_stage "$stage"
# Serialize remote deployments, not arbitrary manual Compose operations.
exec 9>/run/peermesh-relay-deploy.lock
flock -n 9 || fail 'Another Relay deployment is running'
# Recheck the state after obtaining the lock (including container collisions).
actual=$(bash "$stage/remote-deployment.sh" inspect "$dst" "$operator")
[[ $state == "$expected" && $actual == "$expected" ]] || fail 'Remote state changed since inspection'
[[ $state == fresh || $state == ready ]] || fail 'Adoption/resume requires separate review'
pkg="$stage/package"
[[ -d $pkg && ! -L $pkg && -z $(find "$pkg" \( -type l -o ! -user root -o -perm /022 -o \( ! -type f ! -type d \) \) -print -quit) ]] || fail 'Unsafe staged package'
[[ -f $pkg/tools/setup-production.sh && -f $pkg/tools/update-production.sh && -f $pkg/tools/standalone-files.txt ]] || fail 'Incomplete package'
expected_files=$( { sed '/^#/d; /^$/d' "$pkg/tools/standalone-files.txt"; printf '%s\n' shared/admin-credential-tools.js shared/admin-password-policy.js; } | LC_ALL=C sort )
actual_files=$(cd "$pkg" && find . -type f -printf '%P\n' | LC_ALL=C sort)
[[ $actual_files == "$expected_files" ]] || fail 'Staged files differ from manifest'
[[ -z $(find "$pkg" -type f -links +1 -print -quit) ]] || fail 'Hard-linked package file'
if [[ $state == ready ]]; then
  # RI-04A resolves incoming Compose config under the operator identity.
  # Allow traversal of the root-owned stage only by the operator's group;
  # release assets are public source, never configuration or credentials.
  chgrp "$op_gid" "$stage"
  chmod 710 "$stage"
  find "$pkg" -type d -exec chmod 755 {} +
  find "$pkg" -type f -exec chmod a+r {} +
  "$pkg/tools/update-production.sh" "$dst"
else
  [[ -n $operator && -t 0 && -t 1 ]] || fail 'Fresh setup requires operator and terminal'
  # Fresh target must be absent or empty, with no runtime state or DB volume.
  if ! exists "$dst"; then mkdir -m 700 -- "$dst"; fi
  [[ -z $(find "$dst" -mindepth 1 -maxdepth 1 -print -quit) ]] || fail 'Target no longer empty'
  cp -a -- "$pkg/." "$dst/"
  "$dst/tools/setup-production.sh" --operator "$operator"
fi
