# Registry Docker-only Development Tests

Run Registry server tests in Docker rather than installing Node.js, npm or
application dependencies on the development host. This runner is independent
of the running Development and Production Compose stacks.

From `server/registry/`:

```sh
./test.sh --build
./test.sh --e1a
./test.sh test:operator-foundation
./test.sh test:relay-registration-foundation
./test.sh --check
./test.sh --list
./test.sh --all
./test.sh --operator-browser
```

The runner builds `peermesh-registry:dev-test-base` using the existing
`Dockerfile`, then builds `peermesh-registry:dev-test` using `Dockerfile.test`.
Python 3 is added only to the test image for legacy SQLite fixture generation.
The second build uses a temporary context containing only `Dockerfile.test`
and the current Relay source modules `registry_heartbeat_client.js` and
`registry_request_signing.js`. They are copied into `/relay/src/` in the test
image so the existing cross-component heartbeat compatibility test can resolve
its relative import from `/app/scripts/`. The context is cleaned up on exit,
including build failure. No Relay runtime configuration, credentials, database,
node_modules or other Relay files are included. Both source modules must exist
in the sibling `server/relay/src/` directory; the runner fails if either is missing.
Every test invocation rebuilds with normal Docker caching to avoid silently
using stale source. Use a local Docker builder that can resolve the locally
built base image (the standard Docker image store).

Each test uses a fresh non-root container with an isolated network (loopback
remains available), read-only root filesystem and writable `/tmp`. No host
volumes, runtime database, `.env`, Docker socket or published ports are used.
Docker build may need network access to retrieve dependencies and base images.
A failing build or test stops the runner and propagates its exit status.

`--e1a` runs the six E1-A acceptance suites. `--all` runs the explicit allowlist
of headless npm suites (including cross-component heartbeat compatibility);
it contained 23 suites at E1-C, 24 at Docker-accepted E1-D.1, 25 at Docker-accepted E1-D.2a, and 26 at Docker-accepted E1-D.2b; E1-D.3a and E1-D.3b retain 26 headless suites; it does not include browser automation or production preflight tests requiring a different harness. `--list` shows the allowlist.

`--operator-browser` builds `peermesh-registry:dev-test-browser` from `Dockerfile.browser` and runs Chromium account, registration and Admin admission journeys separately, with no external network, no mounts or published ports, read-only root, non-root runtime, dropped capabilities and no-new-privileges. Chromium uses `--no-sandbox` only inside this disposable test harness; never use it for general browsing or production. `--all` and `--operator-browser` both rebuild current source. Owner final E1-C run passed both commands. For interactive local testing see [Portal runbook](registry_operator_portal_runbook.md); its host-network exception is not part of automated tests.
Update it when new isolated suites are added, or legacy suites are removed.

The Production Dockerfile and deployment scripts are unchanged. Without an
npm lockfile, clean builds can resolve different dependency versions; Docker
caching is not a substitute for dependency locking.

For an optional interactive workspace, `./start-dev.sh test` starts the named
`peermesh-registry-dev-test` container and `./stop-dev.sh test` stops it.
Use `docker exec -it peermesh-registry-dev-test sh` for ad hoc diagnostics.
It retains no test data across stop/reboot. The workspace uses Docker `--init`
for signal forwarding to `sleep infinity`; an existing helper-owned workspace
without init is replaced on the next start, even if the image is unchanged.
Stop uses `--timeout 20`; a normal SIGTERM exit (143) is acceptable.
Exit 137 warrants investigation if it recurs. It is not the acceptance runner;
continue to use the fresh isolated `test.sh` containers for authoritative
regression results. `./start-dev.sh test --build` refreshes the workspace image.
See [the Portal runbook](registry_operator_portal_runbook.md) for the separate
persistent local preview. The helpers do not manage the existing project Compose stack.

E1-D.1 tests only the internal registration persistence layer, not a public registration API or UI. The new suite uses isolated SQLite fixtures, including simultaneous writers, quota/capacity, expiry, ownership and rollback checks. No development preview data is used. See the project Relay Registration Contract for the candidate scope.

E1-D.2a adds `./test.sh test:relay-registration-http` (two groups: routing/security with in-memory HTTP streams; real loopback Registry HTTP with disposable SQLite, two operator accounts and restart). No development preview DB or Admin API is used. The owner Docker run passed both groups, all 25 headless suites and Chromium.

E1-D.2b adds `./test.sh test:admin-admission-http` (two groups: mocked HTTP boundary and real loopback Registry subprocess with distinct Admin/Operator sessions, policy modes, concurrent revision conflict, audit and restart). The candidate local adapter run passed 2 new + 13 registration regression groups; owner Docker acceptance of 26 headless suites, one Chromium group, and preview health passed (`f583c2e`). No live preview or Production database/credentials are used.

E1-D.3a extends `./test.sh --operator-browser` with a second isolated Chromium group for the registration UI. Expected output `# tests 2`, `# pass 2`, `# fail 0`. The test uses only isolated fixture accounts and disposable SQLite, seeds terminal records to exercise paging and logical expiry, changes policy through the real Admin API, and simulates a lost response after a committed registration. No live preview or production secrets are used. Local headless checks passed with a temporary SQLite adapter; local Chromium navigation was blocked by administrator policy, but owner Docker acceptance (26 suites and both browser groups) and manual acceptance (15/15) subsequently passed, commit `cb32102`.

E1-D.3b extends `test:admin-admission-http` to four groups (adds page gate/ingress/CSP/session routing and protected Development credential hash persistence, invalid-input and rotation checks). `--operator-browser` now runs three independent groups: account, Operator registration and Admin admission. The third covers authenticated dashboard navigation, all policy modes, explicit confirmation, stale revision, lost committed response, mobile layout and logout. Expected `# tests 3`, `# pass 3`, `# fail 0`. Local candidate headless regression passed 25 focused groups with a temporary SQLite adapter; Chromium was blocked at first navigation. Owner Docker/browser subsequently passed (26 suites, 3 Chromium groups, 4 focused Admin groups); credential setup/rebuild and core manual integration passed (11/15). Four manual checks were deferred to E1-D.4 and subsequently passed. No adapter or production credentials are included.

E1-D.4 adds `./test.sh test:relay-registration-maintenance` to verify the actual runtime maintenance timer (one group, approximately one timer interval). It uses only a disposable SQLite fixture, then read-only observations after restarting Registry with its Operator feature disabled. No direct cleanup call or live preview writes. The headless allowlist now contains 27 suites; `--all` includes this test, so it takes about one additional minute. Chromium still has three groups. Owner Docker acceptance on 2026-12-06: focused maintenance 1/1 PASS (60844.83218 ms), maintenance in full regression 1/1 PASS (60845.218814 ms), all 27 headless suites and 3/3 Chromium groups PASS, zero failures. Final integrated checklist 10/10 PASS; see Portal runbook §9. These are Development results, not full enrollment or production acceptance.
