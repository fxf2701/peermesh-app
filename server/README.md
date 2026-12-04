# PeerMesh Relay Server

PeerMesh Relay Server is an optional store-and-forward relay node used by PeerMesh clients and federation peers.

The relay is designed for:

- Internet-assisted synchronization
- Delay-tolerant networking (DTN)
- Federation between relay nodes
- Community-operated infrastructure
- Independent self-hosted deployments

The relay is intentionally payload-agnostic and does not implement application business logic.

## Architecture Overview

```text
Android App
      |
      v
Relay Node
      |
      v
Federation Peers

Relay Node
      |
      v
Registry
```

Communication Contracts

- Android App <-> Relay Node.
  - See [docs/specs/RELAY_PROTOCOL_SPEC.md](../docs/specs/RELAY_PROTOCOL_SPEC.md)
- Relay Node <-> Federation Peers.
  - See [docs/server/FEDERATION_PROTOCOL.md](../docs/server/FEDERATION_PROTOCOL.md)
- Relay Node <-> Registry.
  - See [docs/server/REGISTRY_PROTOCOL.md](../docs/server/REGISTRY_PROTOCOL.md)

The PeerMesh ecosystem consists of three separate layers:

### Relay

Responsible for:

- event storage
- event synchronization
- ingest/fetch APIs
- federation

### Federation

Responsible for:

- relay-to-relay synchronization
- anti-entropy sync
- peer authentication
- trust-aware connectivity

### Registry

Responsible for:

- relay discovery
- trust distribution
- relay verification
- revocation and policy feeds

Registry is not a relay.

Federation is not a registry.

## Deployment Models

PeerMesh supports multiple deployment models:

### Official PeerMesh Network

Official relay infrastructure operated by PeerMesh.

### Trusted Federation Relay

Community or partner-operated relay approved to participate in official federation infrastructure.

### Independent Relay Network

Self-hosted infrastructure operated independently.

## Protocol Documentation

Before modifying the relay, read:

- [docs/specs/RELAY_PROTOCOL_SPEC.md](../docs/specs/RELAY_PROTOCOL_SPEC.md)
- [docs/server/FEDERATION_PROTOCOL.md](../docs/server/FEDERATION_PROTOCOL.md)
- [docs/server/REGISTRY_PROTOCOL.md](../docs/server/REGISTRY_PROTOCOL.md)
- [docs/SECURITY.md](../docs/SECURITY.md)
- [docs/server/NODE_OPERATOR_GUIDE.md](../docs/server/NODE_OPERATOR_GUIDE.md)

## Documentation Map

The documentation set is organized into several layers.

### Architecture

Start here if you are new to the project.

- [docs/server/INTERNET_RELAY_OPTION.md](../docs/server/INTERNET_RELAY_OPTION.md)
  - High-level architecture and deployment models.
- [docs/server/NODE_OPERATOR_GUIDE.md](../docs/server/NODE_OPERATOR_GUIDE.md)
  - Relay, Federation and Registry overview.
- [server/README.md](README.md)
  - Relay server overview.

### Protocol Specifications

Defines wire-level compatibility contracts.

- [docs/specs/RELAY_PROTOCOL_SPEC.md](../docs/specs/RELAY_PROTOCOL_SPEC.md)
  - Android App ↔ Relay protocol.
- [docs/server/FEDERATION_PROTOCOL.md](../docs/server/FEDERATION_PROTOCOL.md)
  - Relay ↔ Relay federation protocol.
- [docs/server/REGISTRY_PROTOCOL.md](../docs/server/REGISTRY_PROTOCOL.md)
  - Relay ↔ Registry protocol.
- [docs/SECURITY.md](../docs/SECURITY.md)
  - Security model and threat assumptions.

### Operations

Used by operators and DevOps engineers.

- [docs/server/NODE_OPERATOR_GUIDE.md](../docs/server/NODE_OPERATOR_GUIDE.md)
- [server/relay/docs/README.md](../server/relay/docs/README.md)
- [server/registry/docs/README.md](../server/registry/docs/README.md)
- [server/relay/docs/relay_backup_restore_runbook.md](../server/relay/docs/relay_backup_restore_runbook.md)
- [server/relay/docs/relay_deploy_rollback_runbook.md](../server/relay/docs/relay_deploy_rollback_runbook.md)
- [docs/server/RELAY_DEPLOYMENT_MODELS.md](../docs/server/RELAY_DEPLOYMENT_MODELS.md)

### Relay Admin

Used for Relay Admin UI development and operations.

- [docs/server/admin_ui_development_guideline.md](../docs/server/admin_ui_development_guideline.md)
- [docs/server/admin_ui_pages_spec.md](../docs/server/admin_ui_pages_spec.md)
- [server/relay/docs/relay_admin_ui_guide.md](../server/relay/docs/relay_admin_ui_guide.md)
- [server/relay/docs/relay_admin_operator_guide.md](../server/relay/docs/relay_admin_operator_guide.md)

Responsibilities:

- Federation
- Peer management
- Banlists
- Reputation
- Metrics
- Backup / Retention
- Operational visibility

### Registry Admin

Used for Registry service administration.

- [docs/server/registry_admin_development_guideline.md](../docs/server/registry_admin_development_guideline.md)
- [docs/server/registry_admin_pages_spec.md](../docs/server/registry_admin_pages_spec.md)
- [server/registry/docs/registry_admin_ui_guide.md](../server/registry/docs/registry_admin_ui_guide.md)
- [server/registry/docs/registry_admin_operator_guide.md](../server/registry/docs/registry_admin_operator_guide.md)

Responsibilities:

- Relay discovery
- Trust levels
- Relay verification
- Relay certificates
- Revocations
- Policy feeds

### Development Workflow

For most protocol changes:

1. Update specification document.
2. Update implementation.
3. Update tests.
4. Update operator/admin documentation.

### Which document should I read?

| Task | Read First |
|--------|--------|
| Modify Android ↔ Relay communication | [docs/specs/RELAY_PROTOCOL_SPEC.md](../docs/specs/RELAY_PROTOCOL_SPEC.md) |
| Modify federation sync | [docs/server/FEDERATION_PROTOCOL.md](../docs/server/FEDERATION_PROTOCOL.md) |
| Modify relay discovery | [docs/server/REGISTRY_PROTOCOL.md](../docs/server/REGISTRY_PROTOCOL.md) |
| Modify request signing | [docs/specs/RELAY_PROTOCOL_SPEC.md](../docs/specs/RELAY_PROTOCOL_SPEC.md) |
| Deploy a relay node | [docs/server/NODE_OPERATOR_GUIDE.md](../docs/server/NODE_OPERATOR_GUIDE.md) |
| Backup or restore a relay | [server/relay/docs/relay_backup_restore_runbook.md](../server/relay/docs/relay_backup_restore_runbook.md) |
| Deploy or rollback a release | [server/relay/docs/relay_deploy_rollback_runbook.md](../server/relay/docs/relay_deploy_rollback_runbook.md) |
| Develop Relay Admin UI | [docs/server/admin_ui_pages_spec.md](../docs/server/admin_ui_pages_spec.md) |
| Develop Registry Admin UI | [docs/server/registry_admin_pages_spec.md](../docs/server/registry_admin_pages_spec.md) |
| Review security assumptions | [docs/SECURITY.md](../docs/SECURITY.md) |

Main endpoints:

- POST `/v1/events:ingest`
- GET  `/v1/events:fetch`
- GET  `/health`
- GET  `/healthz`
- GET  `/readyz`
- GET  `/metrics`

## Security Model

The relay is **opaque by default**.

The relay stores and forwards event blobs without interpreting application semantics.

The relay does not:

- decrypt application payloads
- execute reducers
- build user identity graphs
- require plaintext access to messages

Integrity and authenticity are verified by clients.

Private deployments may optionally perform additional validation, but this is not required by the protocol.

See:

- [docs/SECURITY.md](../docs/SECURITY.md)
- [docs/specs/RELAY_PROTOCOL_SPEC.md](../docs/specs/RELAY_PROTOCOL_SPEC.md)

## Request Signing

Relay request signing uses:

```text
METHOD
REQUEST_TARGET
TIMESTAMP_SECONDS
SHA256(raw_body_bytes)
```

Headers:

```http
X-Relay-Timestamp
X-Relay-Signature
```

Properties:

- HMAC-SHA256
- hex lowercase encoding
- Unix epoch seconds (UTC)
- raw-body hashing

See:

- [docs/specs/RELAY_PROTOCOL_SPEC.md](../docs/specs/RELAY_PROTOCOL_SPEC.md)

---

## API Examples

Ingest events:

```bash
curl -s -X POST http://localhost:8080/v1/events:ingest \
  -H "Content-Type: application/json" \
  -d '{
    "events": [
      {
        "eid": "11111111-1111-1111-1111-111111111111",
        "gid": "Z29vZGd",
        "ts": 1730000000,
        "exp": 1730003600,
        "body": { "type": "CHAT.MSG", "text": "hello" },
        "sig": "abcd"
      }
    ]
  }'
```

Response:

```json
{
  "accepted": ["11111111-1111-1111-1111-111111111111"],
  "rejected": []
}
```

Fetch events:

```bash
curl -s "http://localhost:8080/v1/events:fetch?gid=Z29vZGd&limit=2"
```

Response:

```json
{
  "events": [
    {
      "eid": "11111111-1111-1111-1111-111111111111",
      "gid": "Z29vZGd",
      "ts": 1730000000,
      "exp": 1730003600,
      "body": { "type": "CHAT.MSG", "text": "hello" },
      "sig": "abcd"
    }
  ],
  "next_cursor": "eyJ0cyI6MTczMDAwMDAwMCwiZWlkIjoiMTExMTExMTEtMTExMS0xMTExLTExMTEtMTExMTExMTExMTExIn0"
}
```

Error example (invalid cursor):

```json
{
  "error": {
    "code": "invalid_cursor",
    "message": "cursor is invalid."
  }
}
```

## Observability

- `/healthz`: liveness (no DB check)
- `/readyz`: readiness (DB connectivity)
- `/metrics`: basic JSON counters
- Request logs are structured JSON and include `req_id`, `method`, `path`,
  `status`, and `duration_ms`.

## Security Operations

TLS is expected to terminate at a reverse proxy or load balancer. Example nginx
config (adjust cert paths and domain):

```nginx
server {
  listen 443 ssl;
  server_name relay.example.org;

  ssl_certificate /etc/letsencrypt/live/relay.example.org/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/relay.example.org/privkey.pem;

  location / {
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_pass http://127.0.0.1:8080;
  }
}
```

If you expose `/metrics`, restrict it to trusted IPs or bind it behind the
reverse proxy.

## Storage

Default storage is Postgres. See:
- `server/relay/config/schema.sql` for table definitions
- `server/.env.example` for environment variables

Required environment:
- `DATABASE_URL` (e.g., `postgres://user:pass@localhost:5432/relay`)
- `DB_WAIT_MAX_RETRIES` (optional, default 20)

## Environment Variables

Core:
- `PORT` (default 8080)
- `DATABASE_URL`
- `DB_WAIT_MAX_RETRIES` (default 20)
- `DB_POOL_MAX` (default 10)
- `DB_IDLE_TIMEOUT_MS` (default 30000)
- `DB_CONN_TIMEOUT_MS` (default 2000)
- `REDIS_URL` (optional, enables shared rate limit + request replay cache)
- `TRUSTED_PROXY_IPS` (comma-separated CIDR/IP allowlist)
- `IP_ALLOWLIST` (comma-separated CIDR/IP allowlist)
- `IP_DENYLIST` (comma-separated CIDR/IP denylist)
- `FEDERATION_PEER_ALLOWLIST` (comma-separated CIDR/IP allowlist)
- `FEDERATION_PEER_BANLIST` (comma-separated peer IDs or CIDR/IPs to block)
- `FEDERATION_PEERS` (comma-separated peer base URLs)
- `FEDERATION_SYNC_GIDS` (comma-separated gids to sync)
- `FEDERATION_SYNC_INTERVAL_SECONDS` (default 60)
- `FEDERATION_SYNC_MAX_BACKOFF_SECONDS` (default 300)
- `FEDERATION_SYNC_JITTER_SECONDS` (default 5)
- `FEDERATION_SYNC_LIMIT` (default 200)
- `FEDERATION_SELF_URL` (this node's base URL, used to avoid self-sync)
- `FEDERATION_SELF_ID` (identifier for loop detection; defaults to self URL)

Limits:
- `MAX_EVENTS_PER_REQUEST` (default 100)
- `MAX_EVENT_BYTES` (default 65536)
- `MAX_REQUEST_BYTES` (default 1000000)
- `FETCH_MAX_LIMIT` (default 200)

Time windows:
- `EVENT_MAX_FUTURE_SECONDS` (default 600)
- `EVENT_EXP_GRACE_SECONDS` (default 300)
- `CLEANUP_INTERVAL_SECONDS` (default 60)
- `CLEANUP_GRACE_SECONDS` (default 300)
- `CLEANUP_USE_ADVISORY_LOCK` (default 1)
- `NONCE_CACHE_TTL_SECONDS` (default 600)

  Used by:
  - event nonce replay protection
  - federation join replay protection

  Not used by relay request signing.

Rate limits:
- `RATE_LIMIT_WINDOW_SECONDS` (default 60)
- `RATE_LIMIT_BURST_WINDOW_SECONDS` (default 10)
- `INGEST_RATE_LIMIT_PER_IP` (default 120)
- `INGEST_RATE_LIMIT_PER_GID` (default 300)
- `FETCH_RATE_LIMIT_PER_IP` (default 120)
- `FETCH_RATE_LIMIT_PER_GID` (default 300)
- `INGEST_BURST_PER_IP` (default 30)
- `INGEST_BURST_PER_GID` (default 60)
- `FETCH_BURST_PER_IP` (default 30)
- `FETCH_BURST_PER_GID` (default 60)

Optional/test:
- `ENABLE_TEST_DB_ERRORS` (default 0)
- `MIGRATIONS_TEST_DATABASE_URL` (test-only)

## Environments

Environment files are now split by purpose:

* Dev/local simulation:
  * `server/.env.dev`
  * `server/docker-compose.dev.yml`
  * `server/start.sh`
  * `server/stop.sh`
* Production relay:
  * `server/relay/.env`
  * `server/relay/docker-compose.yml`
  * `server/relay/start.sh`
  * `server/relay/stop.sh`
* Production registry:
  * `server/registry/.env`
  * `server/registry/docker-compose.yml`
  * `server/registry/start.sh`
  * `server/registry/stop.sh`

## Development vs Production Commands

**Current Relay production procedure:** [Relay Installation & Basic Operation Guide](relay/docs/relay_production_guide.md). Production Relay is an installed standalone package, not a development checkout. Older installation examples are superseded by this guide.

Run development commands from the **repository root**, and Relay production commands from the installed package root. Development and production
use separate launchers, Compose files, and environment files; there is no
`--production` switch for `server/start.sh`.

| Environment | Start | Build and start | Stop | Environment file | Compose file |
| --- | --- | --- | --- | --- | --- |
| Development (Registry + 2 Relays) | `./server/start.sh` | `./server/start.sh --build` | `./server/stop.sh` | `server/.env.dev` | `server/docker-compose.dev.yml` |
| Production Registry | `./server/registry/start.sh` | `./server/registry/start.sh --build` | `./server/registry/stop.sh` | `server/registry/.env` | `server/registry/docker-compose.yml` |
| Production Relay (installed package root) | `./start.sh --wait` | `./start.sh --build --wait` | `./stop.sh` | `.env` | `docker-compose.yml` |

**Development:** The `server/start.sh` launcher enables the `multi` profile by
default, starting one Registry, two Relays, and their local PostgreSQL/Redis
dependencies. See [Development Quick Start](#development-quick-start-registry--two-relays)
for first-time setup and verification.

**Production:** Registry and Relay have independent launchers and must be
configured and operated separately. The commands above are entrypoints, **not**
a complete production deployment procedure. Before running them on a production
host, follow the [Node Operator Guide](../docs/server/NODE_OPERATOR_GUIDE.md)
and the service-specific documentation linked in the Documentation Map. Review
production credentials, signing policy, database configuration, networking,
TLS termination, backups, and deployment/rollback procedures. Do not copy
`server/.env.dev` into a production `.env` or use the dev credential bootstrap
script for production.

Avoid starting production services alongside the development stack on the same
host without first verifying port, container-name, network, and volume
isolation. Neither environment's stop command should be used to manage the
other environment.

## Development Quick Start: Registry + Two Relays

This guide is for a developer setting up the server stack on a new laptop.
Run the commands from the **repository root** unless a step says otherwise.
It starts one Registry, two independent Relays, and their PostgreSQL/Redis
dependencies. It does **not** deploy production services.

### 1. Prerequisites

Install Git, Docker Engine with the Docker Compose V2 plugin, and Node.js.
Verify that Docker is running and your user can access it:

```bash
git --version
docker --version
docker compose version
node --version
docker info
```

Clone the repository using its official Git URL, then enter the checkout:

```bash
git clone <REPOSITORY_URL>
cd peermesh-app
```

Replace `<REPOSITORY_URL>` with the repository's actual clone URL. Do not
run the setup scripts with `sudo` to work around Docker permission problems;
fix Docker access first to avoid root-owned development files.

### 2. Create the development environment file

```bash
cp server/.env.example server/.env.dev
chmod 600 server/.env.dev
```

Review `server/.env.dev` before starting. In particular, check the database,
Redis, Registry, and Relay settings against `server/docker-compose.dev.yml`.
For a local-only setup, the host bindings and ports are:

| Service | Host address | Container port |
| --- | --- | --- |
| Registry | `127.0.0.1:8090` | `8080` |
| Relay 1 | `127.0.0.1:8091` | `8080` |
| Relay 2 | `127.0.0.1:8092` | `8080` |
| PostgreSQL 1 / 2 | `127.0.0.1:5432` / `127.0.0.1:5433` | `5432` |
| Redis 1 / 2 | `127.0.0.1:6379` / `127.0.0.1:6380` | `6379` |

The host ports are configurable using `REGISTRY_HOST_PORT`,
`RELAY_1_HOST_PORT`, and `RELAY_2_HOST_PORT`; the corresponding bind addresses
use `REGISTRY_BIND_IP`, `RELAY_1_BIND_IP`, and `RELAY_2_BIND_IP`.
`DEV_INFRA_BIND_IP` controls the database/Redis host bindings. Keep them on
`127.0.0.1` for laptop-only development. `PORT=8080` refers to the service's
**internal** listening port; it is not the Registry host port.

The development file is local configuration. Do not commit credentials or
private values from `server/.env.dev`.

### 3. Create the local Registry Admin credential

```bash
node server/registry/scripts/bootstrap-dev-admin.js
```

Enter and confirm a password of at least 8 characters. The interactive
script writes `server/registry/config/admin_credentials.dev.json`, which the
dev Registry reads through its read-only config mount. The script refuses to
overwrite an existing credential file. Keep that file private and untracked.

Do not pass the password as a shell argument or store a plaintext password in
the environment file. The local bootstrap script is not the production
credential-rotation procedure.

### 3a. Bootstrap Relay Admin credentials (independent per Relay)

The two development Relays use separate files. Relay 1 keeps the existing
`server/relay/secrets/relay/admin_auth.json`; Relay 2 uses
`server/relay/secrets/relay-2/admin_auth.json`. Existing Relay 1 credentials are **not**
overwritten or copied to Relay 2. Create each missing credential interactively
before starting the multi-relay stack:

```bash
node server/relay/scripts/bootstrap-dev-admin.js
node server/relay/scripts/bootstrap-dev-admin.js --file server/relay/secrets/relay-2/admin_auth.json
```

Bootstrap refuses to overwrite existing credentials. Each password must have at
least 8 characters. Do not commit either credential file.

### 3b. Change Admin passwords

All commands prompt for the **current** password, then the new password twice.
They require a terminal and never accept password arguments:

```bash
node server/relay/scripts/set-admin-password.js
node server/relay/scripts/set-admin-password.js --file server/relay/secrets/relay-2/admin_auth.json
node server/registry/scripts/reset-admin-password.js
```

Relay sessions are rejected after their credential changes. Registry loads
credentials at startup, so **restart only Registry** after a Registry password
change to activate it and invalidate existing sessions. These are authenticated
password changes, not lost-password recovery; for lost passwords, use a
separate operator-controlled recovery procedure.

**Production:** Use the service-specific Docker-only credential utility in the installation/operation guide; for Relay use `./tools/production-node.sh reset` from the installed package root. Never copy development credentials to Production.

### 3c. Recover forgotten Admin passwords (offline)

Forgotten-password recovery is an **operator-controlled, offline procedure**.
It does not require the current password, but requires authorized access
to the host and the correct existing credential file.

From the repository root:

    # Relay 1
    node server/relay/scripts/recover-admin-password.js --file server/relay/secrets/relay/admin_auth.json

    # Relay 2 (development)
    node server/relay/scripts/recover-admin-password.js --file server/relay/secrets/relay-2/admin_auth.json

    # Registry (development)
    node server/registry/scripts/recover-admin-password.js --file server/registry/config/admin_credentials.dev.json

Each script displays the target service, credential path, and username.
Verify the target, type `RECOVER`, then enter and confirm a new password
of at least 8 characters.

Recovery requires an existing credential file. It does not create a
missing account or change the username. Passwords are never accepted
through command-line arguments.

Relay 1 and Relay 2 use independent credentials. Existing Relay sessions
are rejected when checked against the updated credential hash, provided
the running service reads the recovered file.

**Registry requires a restart** after recovery to load the new credential
and invalidate existing sessions.

For production, use the actual server-local credential path and verify
the configured volume mount. Never copy development credentials into
production. Protect host access and credential backups.

### 4. Validate and start the stack

```bash
docker compose --env-file server/.env.dev \
  -f server/docker-compose.dev.yml --profile multi config --quiet

./server/start.sh --build
```

The launcher enables the `multi` profile by default. It starts the Registry,
both Relays, and the separate PostgreSQL/Redis instances needed for local
multi-relay development. The first build may download images and take longer.

### 5. Verify startup

```bash
docker compose --env-file server/.env.dev \
  -f server/docker-compose.dev.yml --profile multi ps

docker compose --env-file server/.env.dev \
  -f server/docker-compose.dev.yml --profile multi \
  logs --tail=50 registry relay relay_2
```

Expect seven running services: `registry`, `relay`, `relay_2`, `postgres`,
`postgres_2`, `redis`, and `redis_2`. Both PostgreSQL containers should report
`healthy`. In the logs, look for `registry_listening`, `server_listening`,
`startup_schema_validation_ok`, and `registry_heartbeat_ok` from both Relays.

The host endpoints are `http://127.0.0.1:8090` (Registry), `:8091` (Relay 1),
and `:8092` (Relay 2). A `404` response at `/` does not by itself mean a
service failed; the root path may not be an API route. A repeated
`federation_not_enabled` / HTTP `403` warning means federation sessions are
not enabled by the current configuration; basic startup and Registry
heartbeats can still succeed. Do not treat that warning as proof of a
successful federation test.

### 6. Stop the development stack

```bash
./server/stop.sh
```

This stops the dev stack without requesting deletion of its named volumes.
Do **not** add `--volumes` or manually prune Docker volumes as part of normal
development shutdown: the volumes may contain important local data.

If startup fails, first check Docker access, whether host ports are already
in use, whether `.env.dev` has the required values, and the affected service's
logs. The `server/start.sh` launcher is for **development only**; production
Relay and Registry have separate launchers listed above.

## Docker Compose

For environment-specific start, build, and stop commands, see
[Development vs Production Commands](#development-vs-production-commands).
For direct development Compose commands and optional profiles, see
[Docker Compose Profiles (Dev)](#docker-compose-profiles-dev).

## Migrations

Create a new migration:

```bash
node scripts/create-migration.js add_events_index
```

Apply migrations:

```bash
npm run migrate:up
```

Rollback last migration:

```bash
npm run migrate:down
```

Step-based migration helper:

```bash
./server/relay/scripts/migrate.sh --up        # apply all pending
./server/relay/scripts/migrate.sh --up 2      # apply next 2 migrations
./server/relay/scripts/migrate.sh --down      # rollback 1 migration
./server/relay/scripts/migrate.sh --down 3    # rollback 3 migrations
```

Dev (two databases):

```bash
set -a
. server/.env.dev
set +a
server/relay/scripts/migrate.sh --dev --up
```

## Operational Notes

### Runtime Behavior

- Cleanup runs every `CLEANUP_INTERVAL_SECONDS`.
- Expired rows are removed when:

```text
exp <= now - CLEANUP_GRACE_SECONDS
```

- Retention is based on `exp` only.
- Event `ts` does not affect cleanup.
- Rate limits and request replay protection are in-memory per process unless `REDIS_URL` is configured.

### Large Dataset Support

For large deployments:

- Optional partitioned schema:
  - `server/relay/config/schema_partitioned.sql`
- Monthly partition creation helper:
  - `./server/relay/scripts/create-partition.sh`

Recommended cron schedule:

```bash
# Run on the first of each month at 00:10 UTC
10 0 1 * * cd /path/to/repo && ./server/relay/scripts/create-partition.sh >> /var/log/relay-partitions.log 2>&1
```

The script uses `DATABASE_URL` and prefers the running Postgres container when available.

### Logging

- Logs are structured JSON.
- Request bodies are not logged.
- Avoid logging sensitive query parameters at reverse proxies.
- Configure log rotation at the process manager, container runtime or host OS.

### Observability

Additional dashboards and monitoring examples:

- `server/relay/docs/relay_grafana_dashboards.md`

For deployment, backup and operational procedures, see the Documentation Map above.

## Registry (Optional)

Registry participation is optional.

A relay may:

- use registry only
- use federation only
- use both
- use neither

Registry participation does not imply federation participation.

See:

- `docs/server/REGISTRY_PROTOCOL.md`

---

## Federation Sync (Optional)

See:

- `docs/server/FEDERATION_PROTOCOL.md`

Relay nodes can pull events from peer nodes on a fixed interval:

1) Apply migrations (adds `federation_cursors` table):

```bash
./server/relay/scripts/migrate.sh --up
```

2) Configure peers and gids:

```
FEDERATION_PEERS=https://peer-a.example.org,https://peer-b.example.org
FEDERATION_SYNC_GIDS=Z29vZGd123,Z29vZGd456
FEDERATION_SELF_URL=https://relay.example.org
```

The relay will periodically fetch `/v1/events:fetch` from each peer and
persist per-peer cursors in `federation_cursors`. Sync retries use exponential
backoff up to `FEDERATION_SYNC_MAX_BACKOFF_SECONDS`. The `FEDERATION_SELF_URL`
and `FEDERATION_SELF_ID` are used to prevent self-sync and detect loops via
`X-Relay-Loop`.

## Docker Compose Profiles (Dev)

The development stack uses `server/docker-compose.dev.yml` and
`server/.env.dev`. Run the following commands from the repository root.

For normal development, prefer the helper scripts:

```bash
# Start Registry + two Relays and their dependencies
./server/start.sh --build

# Start with optional metrics
./server/start.sh --profiles multi,metrics

# Stop the development stack
./server/stop.sh
```

The launcher enables the `multi` profile by default.

For direct Docker Compose operations, explicitly select the development
environment file and the required profiles:

```bash
# Default Compose services (without optional profiles)
docker compose --project-name server \
  --env-file server/.env.dev \
  -f server/docker-compose.dev.yml up -d

# Registry + two Relays
docker compose --project-name server \
  --env-file server/.env.dev \
  -f server/docker-compose.dev.yml \
  --profile multi up -d

# Registry + two Relays + metrics
docker compose --project-name server \
  --env-file server/.env.dev \
  -f server/docker-compose.dev.yml \
  --profile multi --profile metrics up -d
```

Use the same project name, environment file, and profiles when inspecting
or stopping services through Docker Compose. The default project name is
`server`; changing `COMPOSE_PROJECT_NAME` requires corresponding isolated
container-name settings in the development launcher.

Optional profiles are not enabled unless explicitly selected. For details
about service ports, Registry Admin credentials, startup verification, and
safe shutdown, see **Development Quick Start: Registry + Two Relays** above.

## Systemd + Logrotate (Example)

Example unit and logrotate configs live in:
- `server/relay/config/relay.service`
- `server/relay/config/relay.logrotate`

Update the paths in `relay.service` if your install directory differs from
`/opt/disaster-app`, then copy the files to:

```bash
sudo cp server/relay/config/relay.service /etc/systemd/system/disaster-app-relay.service
sudo cp server/relay/config/relay.logrotate /etc/logrotate.d/disaster-app-relay
```

## Helm Chart (Optional)

Helm chart for Kubernetes deployments lives at `server/helm/relay`. It can
provision relay plus Postgres/Redis dependencies, and optional Ingress.

```bash
helm template relay server/helm/relay

# Example: enable ingress and set host.
helm install relay-prod server/helm/relay \
  --set ingress.enabled=true \
  --set ingress.hosts[0].host=relay.example.org
```

## Smoke Test (Fresh Install)

```bash
chmod +x server/relay/scripts/run-smoke-tests.sh
./server/relay/scripts/run-smoke-tests.sh
```

## Node Operator Guide

See:

- `docs/server/NODE_OPERATOR_GUIDE.md`
- `docs/server/RELAY_DEPLOYMENT_MODELS.md`

for production deployment, federation configuration, registry participation and operational guidance.

Important:

`REQUEST_SIGNATURE_ENABLED` should be enabled for production deployments.

If request signing is disabled and no WAF/IP allowlists are configured, the relay may accept unauthenticated public ingest/fetch traffic.

Request signing uses:

```text
METHOD
REQUEST_TARGET
TIMESTAMP_SECONDS
SHA256(raw_body_bytes)
```

See:

- `docs/specs/RELAY_PROTOCOL_SPEC.md`
