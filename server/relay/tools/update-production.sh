#!/usr/bin/env bash
# Run from a NEW standalone package, not the installation being updated.
set -euo pipefail
umask 077
SRC="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)"
fail() { echo "[UPDATE FAIL] $*" >&2; exit 1; }
[[ $(id -u) == 0 ]] || fail 'Run with sudo'
[[ $# == 1 ]] || fail 'Usage: sudo /new/package/tools/update-production.sh /absolute/installed/relay'
DST="$1"
"$SRC/tools/sync-release.sh" --check "$DST"
owner=$(stat -c '%u:%g' "$DST/.peermesh-relay-root")
operator=$(id -nu "${owner%:*}")
[[ $(id -g "$operator") == "${owner#*:}" && $(id -u "$operator") != 0 ]] || fail 'Invalid operator identity'
cd "$DST"
# A healthy existing database is required before any release files are changed.
# Resolve Compose identity without displaying its secret-bearing configuration.
compose=(runuser -u "$operator" -- docker compose --project-directory "$DST" -f "$DST/docker-compose.yml" --env-file "$DST/.env")
read_identity() {
  runuser -u "$operator" -- docker compose --project-directory "$DST" -f "$1" --env-file "$DST/.env" config --format json | docker run --rm -i --pull=never --network none --read-only --entrypoint node node:20-alpine -e 'const c=JSON.parse(require("fs").readFileSync(0,"utf8"));const p=c.name,v=c.volumes?.pg_data?.name;if(!/^[a-z0-9][a-z0-9_-]*$/.test(p)||!v||!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(v))process.exit(1);console.log(p+" "+v);'
}
identity=$(read_identity "$DST/docker-compose.yml") || fail 'Cannot resolve current Compose project/volume'
read -r project volume <<< "$identity"
[[ $(read_identity "$SRC/docker-compose.yml") == "$identity" ]] || fail 'Incoming Compose project/volume differs; update blocked'
check_container() {
  local name="$1" service="$2" result
  result=$(docker inspect --format '{{index .Config.Labels "com.docker.compose.project"}}|{{index .Config.Labels "com.docker.compose.project.working_dir"}}|{{index .Config.Labels "com.docker.compose.service"}}' "$name") || fail "Cannot identify $name"
  [[ "$result" == "$project|$DST|$service" ]] || fail "Container belongs to a different installation: $name"
}
check_container peermesh-relay-postgres postgres
[[ $(docker inspect --format '{{.State.Health.Status}}' peermesh-relay-postgres) == healthy ]] || fail 'Start the existing installation before updating'
[[ $(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Type}}:{{.Name}}{{end}}{{end}}' peermesh-relay-postgres) == "volume:$volume" ]] || fail 'PostgreSQL volume mismatch'
[[ $(docker volume inspect --format '{{index .Labels "com.docker.compose.project"}}|{{index .Labels "com.docker.compose.volume"}}' "$volume") == "$project|pg_data" ]] || fail 'PostgreSQL volume label mismatch'
profiles=()
for spec in peermesh-relay:relay peermesh-relay-backup:relay_backup peermesh-relay-prometheus:prometheus peermesh-relay-grafana:grafana; do
  name=${spec%:*}; service=${spec#*:}
  if docker container inspect "$name" >/dev/null 2>&1; then
    check_container "$name" "$service"
    if [[ $(docker inspect --format '{{.State.Running}}' "$name") == true ]]; then
      case "$service" in relay_backup) profiles+=(backup);; prometheus|grafana) [[ " ${profiles[*]} " == *' metrics '* ]] || profiles+=(metrics);; esac
    fi
  fi
done
# Reuse RI-03 preflight before taking the backup. No host Node.js/pg_dump.
runuser -u "$operator" -- sh "$DST/scripts/production-preflight.sh"
pending=$(mktemp -d "$DST/backups/.update.XXXXXXXX")
trap 'rm -rf -- "$pending"' EXIT
name="relay_$(date -u +%Y%m%dT%H%M%SZ)_${pending##*.}.dump"
"${compose[@]}" exec -T postgres pg_dump -Fc -U postgres relay > "$pending/$name"
[[ -s "$pending/$name" ]] || fail 'Empty database backup'
(cd "$pending" && sha256sum "$name" > "$name.sha256")
chown 20002:20002 "$pending/$name" "$pending/$name.sha256"
chmod 600 "$pending/$name" "$pending/$name.sha256"
mv -T -- "$pending/$name.sha256" "$DST/backups/$name.sha256"
mv -T -- "$pending/$name" "$DST/backups/$name"
rm -rf -- "$pending"; trap - EXIT
printf '[UPDATE PASS] Pre-update database backup: %s\n' "$name"
"$SRC/tools/sync-release.sh" --apply "$DST"
[[ $(read_identity "$DST/docker-compose.yml") == "$identity" ]] || fail 'New Compose project/volume differs; startup blocked'
"$DST/tools/setup-production.sh" --prepare-only --operator "$operator"
args=(--build --wait)
if ((${#profiles[@]})); then
  profile_list=$(IFS=,; echo "${profiles[*]}")
  args+=(--profiles "$profile_list")
fi
runuser -u "$operator" -- "$DST/start.sh" "${args[@]}"
check_container peermesh-relay-postgres postgres
[[ $(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Type}}:{{.Name}}{{end}}{{end}}' peermesh-relay-postgres) == "volume:$volume" ]] || fail 'Post-update volume mismatch'
echo '[UPDATE PASS] Relay updated; same Compose project and PostgreSQL volume'
