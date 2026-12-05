#!/usr/bin/env bash
# Local Developer convenience only; not the Registry/Relay Compose lifecycle.
set -euo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PREVIEW=peermesh-registry-dev-preview
TEST=peermesh-registry-dev-test
OLD=peermesh-registry-ui-preview
VOLUME=peermesh-registry-dev-preview-data
PREVIEW_IMAGE=peermesh-registry:dev-ui-preview
TEST_IMAGE=peermesh-registry:dev-test
LABEL=app.peermesh.scope
SCOPE=registry-local-dev-v1
TARGET=all
BUILD=0
MIGRATE=0
SET_ADMIN=0
usage() {
    cat <<'EOF'
Usage: ./start-dev.sh [all|preview|test] [--build] [--migrate-preview] [--set-admin-password]
  all (default)  Start persistent local Portal preview and isolated test workspace.
  preview        Start only the Portal at http://127.0.0.1:18090/.
  test           Start only the disposable interactive test workspace.
  --build        Rebuild selected images from current checkout (Docker cache).
  --migrate-preview  Import a live old temporary preview once, then stop it.
  --set-admin-password  Prompt for a Development-only Admin password and restart preview (implies --build).
Existing images are reused by default; missing images are built automatically.
EOF
}
fail() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
while (($#)); do
    case "$1" in
        all|preview|test) TARGET="$1";;
        --build) BUILD=1;;
        --migrate-preview) MIGRATE=1;;
        --set-admin-password) SET_ADMIN=1; BUILD=1;;
        --help|-h) usage; exit 0;;
        *) usage >&2; exit 2;;
    esac
    shift
done
[[ "$TARGET" != test || ( "$MIGRATE" == 0 && "$SET_ADMIN" == 0 ) ]] || fail 'Migration and Admin password configuration require preview or all.'
[[ "$MIGRATE" == 0 || "$SET_ADMIN" == 0 ]] || fail 'Migrate first; configure Admin password in a separate invocation.'
[[ -f "$ROOT/../docker-compose.dev.yml" ]] || fail 'Run only from the full Development checkout.'
command -v docker >/dev/null || fail 'Docker required.'
if [[ -n "${DOCKER_CONTEXT:-}" || -z "${DOCKER_HOST:-}" ]]; then
    endpoint="$(docker context inspect --format '{{.Endpoints.docker.Host}}' "$(docker context show)")"
else
    endpoint="$DOCKER_HOST"
fi
[[ "$endpoint" == unix://* ]] || fail 'Only a local Unix-socket Docker daemon is supported.'
docker info >/dev/null
exists() { docker container inspect "$1" >/dev/null 2>&1; }
owned() {
    [[ "$(docker container inspect --format '{{index .Config.Labels "app.peermesh.scope"}}' "$1")" == "$SCOPE" ]] || fail "Container $1 exists but is not owned by this helper."
}
volume_exists() { docker volume inspect "$VOLUME" >/dev/null 2>&1; }
volume_owned() {
    [[ "$(docker volume inspect --format '{{index .Labels "app.peermesh.scope"}}' "$VOLUME")" == "$SCOPE" ]] || fail "Volume $VOLUME exists but is not owned by this helper."
}
# Validate all selected resource names before making any changes.
if [[ "$TARGET" != test ]]; then
    if exists "$PREVIEW"; then owned "$PREVIEW"; volume_exists || fail 'Preview volume missing; refusing to replace it.'; fi
    if volume_exists; then volume_owned; fi
    if exists "$OLD"; then
        [[ "$MIGRATE" == 1 ]] || fail 'Old temporary preview exists. Close its browser tabs; run ./start-dev.sh --migrate-preview before stopping/rebooting it.'
        [[ "$(docker container inspect --format '{{.Config.Image}}|{{.HostConfig.NetworkMode}}|{{.HostConfig.AutoRemove}}|{{.State.Running}}' "$OLD")" == 'peermesh-registry:dev-ui-preview|host|true|true' ]] || fail 'Old preview is not the expected running temporary container.'
        [[ "$(docker container inspect --format '{{range .Config.Env}}{{if eq . "REGISTRY_DB_PATH=/tmp/registry-preview.sqlite"}}yes{{end}}{{end}}' "$OLD")" == yes ]] || fail 'Unexpected old preview database path.'
        ! exists "$PREVIEW" || fail 'New preview already exists; refusing to overwrite its state.'
    elif [[ "$MIGRATE" == 1 ]]; then
        fail 'Old preview is not running; its tmpfs database cannot be recovered by this helper.'
    fi
fi
if [[ "$TARGET" != preview ]] && exists "$TEST"; then owned "$TEST"; fi
if [[ "$TARGET" != test ]]; then
    if [[ "$BUILD" == 1 ]] || ! docker image inspect "$PREVIEW_IMAGE" >/dev/null 2>&1; then
        docker build --tag "$PREVIEW_IMAGE" --file "$ROOT/Dockerfile" "$ROOT"
    fi
fi
if [[ "$TARGET" != preview ]]; then
    if [[ "$BUILD" == 1 ]] || ! docker image inspect "$TEST_IMAGE" >/dev/null 2>&1; then
        "$ROOT/test.sh" --build
    fi
fi
# Stop/recreate only helper-owned containers when their image or required init setting changed.
resume_existing() {
    local name="$1" image="$2"
    exists "$name" || return 1
    owned "$name"
    if [[ "$(docker container inspect --format '{{.Image}}' "$name")" != "$(docker image inspect --format '{{.Id}}' "$image")" ]] ||
       [[ "$name" == "$TEST" && "$(docker container inspect --format '{{.HostConfig.Init}}' "$name")" != true ]] ||
       [[ "$name" == "$PREVIEW" && ( "$SET_ADMIN" == 1 || "$(docker container inspect --format '{{index .Config.Labels "app.peermesh.preview-credential"}}' "$name")" != v1 ) ]]; then
        if [[ "$(docker container inspect --format '{{.State.Running}}' "$name")" == true ]]; then
            docker stop --timeout 20 "$name" >/dev/null || fail "Could not stop $name"
        fi
        docker rm "$name" >/dev/null || fail "Could not remove $name"
        return 1
    fi
    if [[ "$(docker container inspect --format '{{.State.Running}}' "$name")" != true ]]; then
        docker start "$name" >/dev/null || fail "Could not start $name"
    fi
    return 0
}
COMMON=(--read-only --cap-drop ALL --security-opt no-new-privileges --user 20001:20001 --tmpfs /tmp:rw,nosuid,nodev,mode=1777 --env HOME=/tmp)
if [[ "$TARGET" != test ]]; then
    if ! volume_exists; then docker volume create --label "$LABEL=$SCOPE" "$VOLUME" >/dev/null; fi
    volume_owned
    if [[ "$MIGRATE" == 1 ]]; then
        # SQLite online backup includes committed WAL transactions. No raw live DB copy.
        # Keep the original running unless a checked snapshot is imported successfully.
        (
            umask 077
            snapshot="$(mktemp)"
            trap 'rm -f -- "$snapshot"' EXIT
            docker exec "$OLD" node -e '
                const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
                const Database = require("better-sqlite3");
                const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-migrate-"));
                const target = path.join(dir, "snapshot.sqlite");
                (async () => {
                    const db = new Database("/tmp/registry-preview.sqlite", {fileMustExist:true});
                    try { await db.backup(target); db.close(); process.stdout.write(fs.readFileSync(target)); }
                    finally { fs.rmSync(dir,{recursive:true,force:true}); }
                })().catch(e => { console.error(e.message); process.exitCode=1; });
            ' >"$snapshot"
            docker run --rm -i --network none "${COMMON[@]}" \
                --mount "type=volume,source=$VOLUME,target=/app/data" \
                --entrypoint node "$PREVIEW_IMAGE" -e '
                const fs = require("node:fs"), path = require("node:path");
                const Database = require("better-sqlite3");
                const target = "/app/data/registry.sqlite";
                const dir = fs.mkdtempSync("/app/data/.import-");
                const tmp = path.join(dir,"snapshot.sqlite");
                try {
                    if (fs.existsSync(target)) throw Error("Target DB already exists; refusing overwrite");
                    fs.writeFileSync(tmp,fs.readFileSync(0),{mode:0o600,flag:"wx"});
                    const db = new Database(tmp,{readonly:true,fileMustExist:true});
                    try {
                        if (db.pragma("integrity_check",{simple:true}) !== "ok" || !db.prepare("SELECT name FROM sqlite_master WHERE type=? AND name=?").get("table","operator_accounts")) throw Error("Snapshot validation failed");
                    } finally { db.close(); }
                    fs.linkSync(tmp,target); // atomic, fails if the destination exists
                } finally { fs.rmSync(dir,{recursive:true,force:true}); }
                console.log("PASS: committed preview DB imported into persistent volume");
            ' <"$snapshot"
        )
        docker stop --timeout 20 "$OLD" >/dev/null
    fi
    if [[ "$SET_ADMIN" == 1 ]]; then
        # Bash builtins + private stdin only: no plaintext in argv/env/history.
        (
            set +x
            umask 077
            unset password confirmation
            IFS= read -r -s -p 'Development Admin password (8–128 characters): ' password </dev/tty || fail 'Interactive terminal required.'
            printf '\n' >/dev/tty
            IFS= read -r -s -p 'Confirm password: ' confirmation </dev/tty || fail 'Interactive terminal required.'
            printf '\n' >/dev/tty
            [[ "$password" == "$confirmation" ]] || fail 'Passwords do not match.'
            printf '%s' "$password" | docker run --rm -i --network none "${COMMON[@]}" \
                --mount "type=volume,source=$VOLUME,target=/app/data" \
                --entrypoint node "$PREVIEW_IMAGE" scripts/dev-admin-credential.js set || exit 1
            unset password confirmation
        ) || fail 'Credential was not configured; inspect the error before restarting.'
    fi
    # Never recreate the old --rm container; this replacement owns a dedicated volume.
    if ! resume_existing "$PREVIEW" "$PREVIEW_IMAGE"; then
        docker run -d --name "$PREVIEW" --label "$LABEL=$SCOPE" --label app.peermesh.preview-credential=v1 --restart no \
            --network host "${COMMON[@]}" \
            --mount "type=volume,source=$VOLUME,target=/app/data" \
            --env NODE_ENV=development --env HOST=127.0.0.1 --env PORT=18090 \
            --env REGISTRY_DB_PATH=/app/data/registry.sqlite \
            --env REGISTRY_ADMIN_USERNAME=preview-admin \
            --env REGISTRY_OPERATOR_API_ENABLED=1 --env REGISTRY_OPERATOR_INGRESS=loopback \
            --env REGISTRY_OPERATOR_ORIGIN=http://127.0.0.1:18090 \
            --entrypoint sh "$PREVIEW_IMAGE" -ec '
                umask 077
                REGISTRY_ADMIN_PASSWORD_HASH="$(node scripts/dev-admin-credential.js read)"
                export REGISTRY_ADMIN_PASSWORD_HASH
                exec node src/index.js
            ' >/dev/null
    fi
    ready=0
    for ((i=0;i<20;i++)); do
        if docker exec "$PREVIEW" node -e 'fetch("http://127.0.0.1:18090/healthz",{signal:AbortSignal.timeout(1000)}).then(async r=>{const j=await r.json();if(!r.ok||j.status!=="ok"||j.role!=="registry")process.exit(1)}).catch(()=>process.exit(1))' >/dev/null 2>&1; then ready=1; break; fi
        sleep 1
    done
    [[ "$ready" == 1 ]] || fail "Preview not healthy; inspect docker logs $PREVIEW (volume retained)."
    echo 'Portal ready: http://127.0.0.1:18090/'
    echo "Persistent volume: $VOLUME"
    echo 'Development Admin: http://127.0.0.1:18090/admin (preview-admin; configure with --set-admin-password)'
fi
if [[ "$TARGET" != preview ]]; then
    if ! resume_existing "$TEST" "$TEST_IMAGE"; then
        docker run -d --name "$TEST" --label "$LABEL=$SCOPE" --restart no \
            --init --network none "${COMMON[@]}" --env NODE_ENV=test --env npm_config_cache=/tmp/npm-cache \
            --entrypoint sleep "$TEST_IMAGE" infinity >/dev/null
    fi
    echo "Interactive test workspace: docker exec -it $TEST sh"
    echo 'Official acceptance still uses ./test.sh --all and ./test.sh --operator-browser.'
fi
