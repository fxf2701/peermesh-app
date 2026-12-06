#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
BASE_IMAGE=peermesh-registry:dev-test-base
TEST_IMAGE=peermesh-registry:dev-test

# Explicit allowlist: do not accidentally run administrative npm scripts,
# browser tests or host-oriented production preflight tests.
E1A_SUITES=(
    test:operator-crypto
    test:operator-foundation
    test:schema-migration
    test:signing
    test:smoke
    test:admin-onboarding-bundle
)
ALL_SUITES=(
    "${E1A_SUITES[@]}"
    test:signed-heartbeat-compat
    test:federation-sessions
    test:client-access-grants
    test:client-abuse-reports
    test:client-beta-program
    test:client-feedback
    test:client-moderation-reports
    test:admin-federation
    test:admin-metrics
    test:admin-reason-guards
    test:admin-pagination
    test:admin-beta-program
    test:admin-feedback
    test:audit-export
    test:trust-history
    test:operator-http
    test:operator-portal
    test:relay-registration-foundation
    test:relay-registration-http
    test:admin-admission-http
    test:relay-registration-maintenance
)

usage() {
    cat <<'USAGE'
Usage: ./test.sh --build | --e1a | --all | --check | --list | --operator-browser | test:<suite>
  --build  Build test images only.
  --e1a    Run syntax checks and the six E1-A acceptance suites.
  --all    Run syntax checks and all supported headless Registry suites.
  --check  Run JavaScript syntax checks only.
  --list   List supported headless npm test suites (no Docker required).
  --operator-browser  Run isolated Chromium Operator Portal and Admin admission acceptance.
  test:*   Run one listed npm test suite.

Every test invocation builds from the current source (Docker cache enabled).
No runtime database, credentials, host mounts or published ports are used.
Browser acceptance is separate from --all; production preflight is excluded.
USAGE
}

if [[ $# -ne 1 ]]; then usage >&2; exit 2; fi
case "$1" in
    --help|-h) usage; exit 0 ;;
    --list) printf '%s\n' "${ALL_SUITES[@]}"; exit 0 ;;
    --build|--e1a|--all|--check|--operator-browser) ;;
    test:*)
        supported=false
        for suite in "${ALL_SUITES[@]}"; do
            if [[ "$1" == "$suite" ]]; then supported=true; break; fi
        done
        if [[ "$supported" != true ]]; then
            echo "Unsupported suite: $1 (see --list)" >&2
            exit 2
        fi
        ;;
    *) usage >&2; exit 2 ;;
esac

command -v docker >/dev/null || { echo 'Docker is required.' >&2; exit 1; }

build_images() (
    # Stage an explicit source-only allowlist, never the entire server tree.
    # The subshell EXIT trap removes the temporary build context on failure too.
    local test_context
    local relay_src="$ROOT/../relay/src"
    test_context="$(mktemp -d)"
    trap 'rm -rf -- "$test_context"' EXIT
    mkdir -p -- "$test_context/relay-src"
    cp -- "$ROOT/Dockerfile.test" "$test_context/Dockerfile.test"
    cp -- "$relay_src/registry_heartbeat_client.js" \
        "$relay_src/registry_request_signing.js" "$test_context/relay-src/"

    docker build --tag "$BASE_IMAGE" --file "$ROOT/Dockerfile" "$ROOT"
    docker build --tag "$TEST_IMAGE" --file "$test_context/Dockerfile.test" \
        --build-arg "REGISTRY_TEST_BASE=$BASE_IMAGE" "$test_context"
)

run_test() {
    docker run --rm --network none --read-only \
        --tmpfs /tmp:rw,nosuid,nodev,mode=1777 \
        --env HOME=/tmp --env npm_config_cache=/tmp/npm-cache \
        --entrypoint sh "$TEST_IMAGE" -ec "$@"
}

check_syntax() {
    run_test 'for file in src/*.js src/public/operator/*.js scripts/test-*.js scripts/operator-portal-test-fixture.js; do node --check "$file"; done
        echo "PASS: JavaScript syntax"'
}

run_suite() {
    printf '\n=== %s ===\n' "$1"
    run_test 'npm run "$1"' registry-test "$1"
}

build_images
case "$1" in
    --build) ;;
    --operator-browser)
        docker build --tag peermesh-registry:dev-test-browser --file "$ROOT/Dockerfile.browser" "$ROOT"
        docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges \
            --tmpfs /tmp:rw,nosuid,nodev,mode=1777 --env HOME=/tmp --env npm_config_cache=/tmp/npm-cache \
            --entrypoint sh peermesh-registry:dev-test-browser -ec "npm run test:operator-portal-browser"
        ;;
    --check) check_syntax ;;
    --e1a)
        check_syntax
        for suite in "${E1A_SUITES[@]}"; do run_suite "$suite"; done
        echo '=== ALL E1-A TEST SUITES PASSED ==='
        ;;
    --all)
        check_syntax
        for suite in "${ALL_SUITES[@]}"; do run_suite "$suite"; done
        echo '=== ALL SUPPORTED HEADLESS REGISTRY TEST SUITES PASSED ==='
        ;;
    *) run_suite "$1" ;;
esac
