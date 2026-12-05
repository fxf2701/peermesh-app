#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TARGET="${1:-all}"
case "$TARGET" in
    --help|-h) echo 'Usage: ./stop-dev.sh [all|preview|test] (retains all images and volumes)'; exit 0;;
    all|preview|test) ;;
    *) echo 'Usage: ./stop-dev.sh [all|preview|test]' >&2; exit 2;;
esac
[[ $# -le 1 && -f "$ROOT/../docker-compose.dev.yml" ]] || { echo 'Use from the full Development checkout.' >&2; exit 1; }
command -v docker >/dev/null
if [[ -n "${DOCKER_CONTEXT:-}" || -z "${DOCKER_HOST:-}" ]]; then
    endpoint="$(docker context inspect --format '{{.Endpoints.docker.Host}}' "$(docker context show)")"
else
    endpoint="$DOCKER_HOST"
fi
[[ "$endpoint" == unix://* ]] || { echo 'Only a local Unix-socket Docker daemon is supported.' >&2; exit 1; }
docker info >/dev/null
names=()
[[ "$TARGET" == test ]] || names+=(peermesh-registry-dev-preview)
[[ "$TARGET" == preview ]] || names+=(peermesh-registry-dev-test)
# Preflight ownership for all selected containers before stopping any.
for name in "${names[@]}"; do
    if docker container inspect "$name" >/dev/null 2>&1; then
        [[ "$(docker container inspect --format '{{index .Config.Labels "app.peermesh.scope"}}' "$name")" == registry-local-dev-v1 ]] || { echo "Refusing to stop unrelated container: $name" >&2; exit 1; }
    fi
done
for name in "${names[@]}"; do
    if docker container inspect "$name" >/dev/null 2>&1 && [[ "$(docker container inspect --format '{{.State.Running}}' "$name")" == true ]]; then
        docker stop --timeout 20 "$name"
    fi
done
echo 'Stopped selected Development containers. Persistent preview data and images retained.'
if docker container inspect peermesh-registry-ui-preview >/dev/null 2>&1; then
    echo 'Old temporary preview was not stopped. Migrate it with start-dev.sh --migrate-preview before rebooting.' >&2
fi
