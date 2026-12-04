#!/usr/bin/env bash
# Local-only test: SSH, rsync transport, Docker and setup/update are mocked.
# The real remote helper, filesystem checks, staging and cleanup are exercised.
set -euo pipefail
[[ $(id -u) == 0 && $# == 1 ]] || { echo 'Usage: sudo test-remote-deployment.sh OPERATOR' >&2; exit 1; }
operator=$1; owner="$(id -u "$operator"):$(id -g "$operator")"
[[ ${owner%:*} != 0 && ${owner%:*} != 20002 ]]
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
T=$(mktemp -d /opt/peermesh-relay-test.XXXXXXXX); chmod 755 "$T"
trap 'rm -rf -- "$T"' EXIT
mkdir -p "$T/bin" "$T/source/tools" "$T/targets"
export TRACE="$T/trace" SSH_TRACE="$T/ssh-trace" MOCK_OPERATOR="$operator" MOCK_REAL_RUNUSER MOCK_REAL_RSYNC
MOCK_REAL_RSYNC=$(command -v rsync)
MOCK_REAL_RUNUSER=$(command -v runuser)
: > "$TRACE"
cp "$ROOT/deploy.sh" "$T/source/deploy.sh"
cp "$ROOT/tools/remote-deployment.sh" "$T/source/tools/remote-deployment.sh"
cat > "$T/bin/ssh" <<'MOCK'
#!/bin/bash
set -eu
while [[ $1 == -* ]]; do case $1 in -p) shift;; -T|-t) :;; *) exit 1;; esac; shift; done
[[ $1 == root@mock-host ]] || exit 1
printf 'ssh invoked\n' >> "$SSH_TRACE"
shift
exec bash -c "$1"
MOCK
cat > "$T/bin/rsync" <<'MOCK'
#!/bin/bash
set -eu
src=${@: -2:1}; dst=${@: -1}; dst=${dst#*:}
[[ $dst =~ ^/var/tmp/peermesh-relay-release\.[a-zA-Z0-9]{8}/$ ]]
printf 'upload %s\n' "$dst" >> "$TRACE"
"$MOCK_REAL_RSYNC" -rt --chmod=go-w "$src" "$dst"
MOCK
cat > "$T/bin/docker" <<'MOCK'
#!/bin/bash
set -eu
case "$1:$2" in
 info:*) :;;
 compose:version) :;;
 ps:-a) printf '%s' "${MOCK_NAMES:-}";;
 volume:ls) printf '%s' "${MOCK_VOLUMES:-}";;
 inspect:--format) printf 'mock safe metadata\n';;
 *) exit 1;;
esac
MOCK
# Do not call actual Docker; runuser checks use the fake docker command.
cat > "$T/bin/runuser" <<'MOCK'
#!/bin/bash
[[ $1 == -u && $3 == -- && $2 == "$MOCK_OPERATOR" ]] || exit 1
shift 3
if [[ $1 == docker ]]; then exec "$@"; fi
exit 1
MOCK
cat > "$T/source/tools/package-standalone.sh" <<'MOCK'
#!/bin/bash
set -eu
p=$1; mkdir -m 700 "$p"; mkdir -m 700 "$p/tools" "$p/shared"
printf '%s\n' tools/standalone-files.txt tools/setup-production.sh tools/update-production.sh docker-compose.yml > "$p/tools/standalone-files.txt"
touch "$p/shared/admin-credential-tools.js" "$p/shared/admin-password-policy.js" "$p/docker-compose.yml"
cat > "$p/tools/update-production.sh" <<'UPDATE'
#!/bin/bash
set -eu
[[ -f $1/.peermesh-relay-root && -f $1/.env ]]
p=$(cd "$(dirname "$0")/.." && pwd)
# The real RI-04A update reads incoming Compose config under operator identity.
"$MOCK_REAL_RUNUSER" -u "$MOCK_OPERATOR" -- test -r "$p/docker-compose.yml"
printf 'update %s\n' "$1" >> "$TRACE"
[[ ${MOCK_FAIL_UPDATE:-0} != 1 ]]
UPDATE
cat > "$p/tools/setup-production.sh" <<'SETUP'
#!/bin/bash
set -eu
[[ $1 == --operator && $2 == "$MOCK_OPERATOR" && -t 0 && -t 1 ]]
printf 'setup %s\n' "$2" >> "$TRACE"
SETUP
chmod 755 "$p/tools/"*.sh
MOCK
chmod 755 "$T/bin/"* "$T/source/tools/package-standalone.sh"
export PATH="$T/bin:$PATH"
# mock docker info accepts one argument as real docker does
sed -i 's/"$1:$2"/"$1:${2:-}"/' "$T/bin/docker"
deploy() { bash "$T/source/deploy.sh" --operator "$operator" "$@"; }
# Removed adoption commands must fail before SSH, including on a fresh host.
for mode in apply dry-run; do
  args=(--adopt)
  if [[ $mode == dry-run ]]; then args+=(--dry-run); fi
  if output=$(deploy "${args[@]}" "root@mock-host:$T/targets/fresh" 2>&1); then exit 1; fi
  grep -Fq 'Legacy adoption is not supported' <<< "$output"
done
[[ ! -e $SSH_TRACE && ! -s $TRACE && ! -e $T/targets/fresh ]]
echo '[PASS] Removed adoption modes rejected before SSH or upload'
ready="$T/targets/ready"; mkdir "$ready"; chown "$owner" "$ready"; chmod 750 "$ready"
printf 'peermesh-relay-v1 %s ready\n' "$owner" > "$ready/.peermesh-relay-root"
chown "$owner" "$ready/.peermesh-relay-root"; chmod 600 "$ready/.peermesh-relay-root"
printf 'synthetic config\n' > "$ready/.env"; chown "$owner" "$ready/.env"; chmod 600 "$ready/.env"
before=$(sha256sum "$ready/.env" "$ready/.peermesh-relay-root")
deploy --dry-run "root@mock-host:$ready"
[[ ! -s $TRACE ]]
deploy "root@mock-host:$ready"
[[ $(sha256sum "$ready/.env" "$ready/.peermesh-relay-root") == "$before" ]]
grep -Fxq "update $ready" "$TRACE"
stage=$(awk '/^upload / {print $2}' "$TRACE"); [[ ! -e $stage ]]
echo '[PASS] Ready deployment stages release, calls update, operator can read incoming Compose, cleans stage'
: > "$TRACE"
if MOCK_FAIL_UPDATE=1 deploy "root@mock-host:$ready"; then exit 1; fi
stage=$(awk '/^upload / {print $2}' "$TRACE"); [[ ! -e $stage ]]
[[ $(sha256sum "$ready/.env" "$ready/.peermesh-relay-root") == "$before" ]]
echo '[PASS] Failed update propagates failure and cleans staging'

legacy="$T/targets/legacy"; mkdir "$legacy"; touch "$legacy/docker-compose.yml" "$legacy/package.json" "$legacy/.env"
: > "$TRACE"
deploy --inspect "root@mock-host:$legacy"
if deploy "root@mock-host:$legacy"; then exit 1; fi
[[ ! -s $TRACE && ! -e $legacy/.peermesh-relay-root ]]
echo '[PASS] Legacy inspection is read-only; deployment refuses adoption'
# Model the actual legacy VPS: private operator group, group-writable chain.
legacy_parent="$T/targets/legacy-parent"; mkdir "$legacy_parent"
legacy_group="$legacy_parent/relay"; mkdir "$legacy_group"
chown "$owner" "$legacy_parent" "$legacy_group"
chmod 775 "$legacy_parent" "$legacy_group"
touch "$legacy_group/docker-compose.yml" "$legacy_group/package.json"
printf 'PORT=8080\nREQUEST_SIGNATURE_SECRET=DO_NOT_PRINT\n' > "$legacy_group/.env"
legacy_before=$(sha256sum "$legacy_group/.env" "$legacy_group/docker-compose.yml" "$legacy_group/package.json")
: > "$TRACE"
output=$(deploy --inspect "root@mock-host:$legacy_group" 2>&1)
grep -Fq "Group-writable legacy directory: $legacy_group (mode=775)" <<< "$output"
grep -Fq "Group-writable legacy directory: $legacy_parent (mode=775)" <<< "$output"
grep -Fq '[DEPLOY] Remote state: legacy' <<< "$output"
grep -Fq 'PORT=8080' <<< "$output"
if grep -Fq 'DO_NOT_PRINT' <<< "$output"; then exit 1; fi
if deploy --dry-run "root@mock-host:$legacy_group"; then exit 1; fi
if deploy "root@mock-host:$legacy_group"; then exit 1; fi
[[ $(sha256sum "$legacy_group/.env" "$legacy_group/docker-compose.yml" "$legacy_group/package.json") == "$legacy_before" ]]
[[ $(stat -c '%a' "$legacy_group") == 775 && $(stat -c '%a' "$legacy_parent") == 775 ]]
[[ ! -s $TRACE && ! -e $legacy_group/.peermesh-relay-root ]]
chmod 777 "$legacy_group"
if deploy --inspect "root@mock-host:$legacy_group"; then exit 1; fi
chmod 775 "$legacy_group"
ln -s "$legacy_group" "$legacy_parent/linked"
if deploy --inspect "root@mock-host:$legacy_parent/linked"; then exit 1; fi
chmod 775 "$ready"
if deploy --inspect "root@mock-host:$ready"; then exit 1; fi
chmod 750 "$ready"
[[ ! -s $TRACE ]]
echo '[PASS] Legacy group-write inventory warns; strict dry-run/apply and unsafe inventory remain blocked; no changes'

printf 'peermesh-relay-v1 %s pending\n' "$owner" > "$ready/.peermesh-relay-root"
deploy --inspect "root@mock-host:$ready"
if deploy "root@mock-host:$ready"; then exit 1; fi
[[ ! -s $TRACE ]]
echo '[PASS] Pending installation is not silently resumed'

fresh="$T/targets/fresh"
deploy --dry-run "root@mock-host:$fresh"
[[ ! -e $fresh && ! -s $TRACE ]]
if MOCK_NAMES=peermesh-relay deploy --dry-run "root@mock-host:$fresh"; then exit 1; fi
if MOCK_VOLUMES=fresh_pg_data deploy --dry-run "root@mock-host:$fresh"; then exit 1; fi
if deploy --delete "root@mock-host:$fresh"; then exit 1; fi
if deploy "root@mock-host:$T/targets/../fresh"; then exit 1; fi
ln -s "$legacy" "$T/targets/linked"
if deploy --dry-run "root@mock-host:$T/targets/linked"; then exit 1; fi
[[ ! -s $TRACE ]]
# PTY required for fresh interactive setup. No real password or Docker is used.
command -v script >/dev/null
script -qec "bash '$T/source/deploy.sh' --operator '$operator' 'root@mock-host:$fresh'" /dev/null </dev/null
[[ -f $fresh/tools/setup-production.sh ]]
grep -Fxq "setup $operator" "$TRACE"
stage=$(awk '/^upload / {print $2}' "$TRACE"); [[ ! -e $stage ]]
echo '[PASS] Fresh collision checks, unsafe paths, destructive modes and interactive setup routing'
