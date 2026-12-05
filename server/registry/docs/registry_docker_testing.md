# Registry Docker-only Development Tests

Run Registry server tests in Docker rather than installing Node.js, npm or
application dependencies on the development host. This runner is independent
of the running Development and Production Compose stacks.

From `server/registry/`:

```sh
./test.sh --build
./test.sh --e1a
./test.sh test:operator-foundation
./test.sh --check
./test.sh --list
./test.sh --all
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
it does not include browser automation or production preflight tests requiring
a different harness. `--list` shows the allowlist.
Update it when new isolated suites are added, or legacy suites are removed.

The Production Dockerfile and deployment scripts are unchanged. Without an
npm lockfile, clean builds can resolve different dependency versions; Docker
caching is not a substitute for dependency locking.
