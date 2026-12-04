# Relay Installation & Basic Operation Guide

Status: installation and basic operational baseline accepted on 2026-12-04. PeerMesh is an experimental research project; this is not a certification of production security, protocol interoperability or availability.

## 1. Supported operating model

- Linux with rootful Docker Engine and Docker Compose; one production Relay per host. No host Node.js, npm or PostgreSQL client required.
- Build a standalone package from a reviewed source revision. Production is not a checkout of the development simulation. Registry plus two Relays remains a development-only topology.
- Choose an existing non-root Linux operator with Docker access. Docker access is privileged (effectively root-equivalent); restrict it to trusted administrators. The application and backup utility run as UID/GID `20002:20002`.
- Choose a dedicated absolute installation path with an existing trusted parent chain, no symlinks, and no group/world-write permissions. Do not change a shared parent without assessing other services.
- Compose project and `pg_data` volume identity must remain stable. The default project follows the installation directory name; for a directory named `relay`, the volume is `relay_pg_data`. Do not change project overrides or move an installed service casually.
- Default HTTP binding is `127.0.0.1:8080` (container port 8080); PostgreSQL is internal-only. `RELAY_HOST_PORT` sets the host port, not `PORT`. A host reverse proxy with TLS is optional for local installation and required for normal Internet exposure; restrict Admin access to authorized operators, and keep metrics/readiness private as appropriate. Do not open the database port.
- Fresh setup enables request signatures and leaves Registry integration disabled.

## 2. Prepare the host and package

On the target host, install Docker and the Compose plugin, create the operator and grant Docker access according to your system's administration policy. For remote deployment, the SSH identity must be root or have non-interactive sudo; rsync must be available at both ends. Confirm Docker and Compose work under the operator identity. The reviewed baseline uses `node:20-alpine` and `postgres:16` images; access to image registries and package repositories is required for first provisioning/build. Review runtime support and security updates separately before broader production use.

### A. Local installation from a standalone package

On a source machine, from the repository root (GNU shell utilities required; packaging does not need Docker, Node.js or npm):

```bash
WORK=$(mktemp -d)
./server/relay/tools/package-standalone.sh "$WORK/relay"
```

The output must not exist and must be outside the server source tree. Transfer only the resulting package to the chosen new installation directory over a trusted channel. Preserve executable modes. Do not transfer `.env.dev`, runtime data or development credentials. Use a clean, dedicated path, e.g. `/opt/peermesh/relay` with trusted parents. Then on the target host:

```bash
cd /opt/peermesh/relay
sudo ./tools/setup-production.sh --operator peermesh
```

Replace `peermesh` with your existing operator. Setup generates production configuration and local secrets if absent, prompts for a new Admin password on an interactive terminal, validates the installation, builds the image and starts Relay and PostgreSQL. `--prepare-only` provisions without startup. To start afterward as the operator, use `./start.sh --build --wait`. Do not create an empty credential manually or copy development secrets.

### B. Remote installation from the development repository

Set deployment target values in `server/.env.dev` on the source machine (example only; not the production `.env`):

```dotenv
RELAY_DEPLOY_USER=root
RELAY_DEPLOY_HOST=relay-host.example.org
RELAY_DEPLOY_PORT=22
RELAY_DEPLOY_PATH=/opt/peermesh/relay
RELAY_DEPLOY_OPERATOR=peermesh
```

```bash
./server/relay/deploy.sh --dry-run --operator peermesh
./server/relay/deploy.sh --operator peermesh
```

Proceed only when the dry-run reports `fresh` for a new install. The second command packages, stages via SSH/rsync, provisions and starts services, waits for health, and cleans staging. Use an interactive terminal. `--inspect` is a read-only inventory; dry-run checks installation state, not all application prerequisites. `legacy` and `pending` block ordinary remote deployment. Legacy adoption is not implemented/supported; do not bypass guards by creating or deleting markers. Never use a destructive cleanup as a routine repair. `deploy.sh` is source-side only and is not included in the standalone package.

## 3. First-start verification

From the installation root, as operator:

```bash
cat .peermesh-relay-root
docker compose ps
docker exec peermesh-relay id
docker compose exec -T postgres psql -U postgres -d relay -tAc 'SELECT COUNT(*) FROM schema_migrations;'
curl -fsS http://127.0.0.1:8080/healthz
curl -fsS http://127.0.0.1:8080/readyz
```

Use the configured host endpoint if different. Expected for the accepted baseline: healthy Relay and PostgreSQL, UID/GID 20002, 17 migrations, `{"status":"ok"}` and `{"status":"ok","db":"ok"}` respectively. Verify named volume and no published PostgreSQL host port in `docker compose ps`. Open `/admin` through an authorized private or TLS-protected route and log in as `admin` using the password entered at setup. Verify unrelated services if sharing the host.

Metadata (inspect runtime-owned paths as root, not by weakening permissions):

| Path | Mode | Owner |
| --- | --- | --- |
| Installation root | 0750 | operator |
| `.env`, `.peermesh-relay-root` | 0600 | operator |
| `secrets/` | 0700 | operator |
| `secrets/relay/`, `data/`, `backups/`, `logs/` | 0700 | 20002:20002 |
| `secrets/relay/admin_auth.json` | 0600 | 20002:20002 |

Marker format: `peermesh-relay-v1 <operator-uid>:<operator-gid> ready`. `ready` means provisioning completed, not that services are healthy. Do not hand-edit the marker. The runtime credential path is `/app/admin-secrets/admin_auth.json`; `/app/config` is read-only. Protect `.env`, secrets, runtime data, backups and logs. Do not paste `docker compose config`, full container environment or credential files into support conversations.

## 4. Daily operations

Run as the installation operator, from the installed package root:

```bash
./start.sh --wait
docker compose ps
docker compose logs --tail=100 relay postgres
./stop.sh
```

Choose commands as needed; the last command stops services. Restart with `./stop.sh && ./start.sh --wait`, specifying previously enabled profiles when restarting. Stop brings down all production profiles, never removes the database volume. Never pass `--volumes` or use `docker compose down -v` for normal operation. Do not run global Docker pruning commands for maintenance of this service.

Optional backup service: `./start.sh --profiles backup --wait`. Optional metrics: `./start.sh --profiles metrics --wait` (review exposure and credentials first); combine using `--profiles backup,metrics`. Metrics profile acceptance and long-running backup retention are outside the completed tests. Review the active profile set before changes. For authorized config changes preserve `.env` ownership/mode, keep a protected copy, coordinate downtime and use stop/start with the chosen profiles; `docker restart` alone does not load changed environment values. Start runs preflight; it is not a substitute for functional checks.

Admin password operations (interactive, no password arguments):

```bash
./tools/production-node.sh reset
# OR, only for forgotten password recovery:
./tools/production-node.sh recover
```

Use reset with the current password; recovery requires explicit `RECOVER` confirmation and an existing valid credential. Verify new login and previous session rejection. See [Admin operator guide](relay_admin_operator_guide.md). Do not recreate credentials on ordinary updates.

## 5. Backup and updates

As the operator, with a running database:

```bash
./tools/backup-production.sh backup
# Replace with the exact basename reported by the preceding command:
./tools/backup-production.sh restore-drill relay_TIMESTAMP_SUFFIX.dump
```

The drill checks the checksum and restores to a disposable database on the same PostgreSQL server, then removes that database. It does not overwrite live data. Keep backup/restore markers and backup files protected. The dump covers PostgreSQL only; separately protect `.env`, credentials, configuration, runtime files and off-host backups. See [backup runbook](relay_backup_restore_runbook.md).

Remote updates use the same `deploy.sh` command from the development repository after `--dry-run` reports `ready`. The update requires an existing healthy PostgreSQL service and preflight, takes a database dump before synchronizing release files, preserves the project/volume, existing credentials and operator state, rebuilds and waits for health. For a local package update use `sudo /absolute/new/package/tools/update-production.sh /absolute/installed/relay`. Keep the new package separate from the installation. Do not rsync directly onto the live installation. There is no automatic rollback. Review migration compatibility, secure recovery artifacts and restore-drill results before an update; see [deployment runbook](relay_deploy_rollback_runbook.md).

## 6. Fresh installation defaults

Fresh installs leave `REGISTRY_HEARTBEAT_ENABLED`, `REGISTRY_CLIENT_ACCESS_GRANTS_ENABLED`, `CLIENT_RELAY_SESSIONS_ENABLED` and `REGISTRY_FEDERATION_SESSIONS_ENABLED` at `0`. Registry listing is not required for installation acceptance. Network participation is outside this guide's accepted operational procedure.

## 7. Acceptance and limitations (2026-12-04)

- Local standalone packaging, provisioning, credential reset/recovery, runtime preflight, backup/restore drill, package update and stop/start were accepted in RI-01 through RI-04A.
- Live fresh SSH deployment, non-root UID/GID, permissions, database initialization (17 migrations), no PostgreSQL host publication, local health/readiness, staging cleanup, public HTTPS and Admin login were accepted in RI-04C.2. Existing Registry and website remained operational.
- Live ordinary SSH redeployment of a ready installation has not yet been accepted; local package-update and mocked remote-update tests are not equivalent. Long-running backup retention, metrics, full disaster recovery, Kubernetes/systemd deployment, complete client protocol and federation behavior were not accepted by this task.
- No supported legacy adoption procedure. Never assume a fresh install is a migration or restore.

See [operator documentation index](README.md) for additional references.

---

## Appendix: Deferred network references

The following original network sections are preserved for later review. They are not part of the accepted installation procedure. Do not enable these settings or distribute Registry-wide secrets based on these examples.

## Optional: enable registry participation

Only turn these on if this relay should participate in a registry-managed
ecosystem:

```bash
REGISTRY_HEARTBEAT_ENABLED=1
REGISTRY_URL=https://registry.example.com
REGISTRY_SHARED_SECRET=change-me

REGISTRY_CLIENT_ACCESS_GRANTS_ENABLED=1
REGISTRY_CLIENT_ACCESS_GRANT_SIGNING_SECRET=change-me
CLIENT_RELAY_SESSIONS_ENABLED=1
CLIENT_RELAY_SESSION_BINDING_SECRET=change-me

REGISTRY_FEDERATION_SESSIONS_ENABLED=1
REGISTRY_FEDERATION_SESSION_SIGNING_SECRET=change-me
```

These settings are not required for a standalone self-hosted relay.

## Relay Network Operations (Seed + Join)

To bootstrap a relay network, keep at least one **seed relay** online. A seed relay is
structurally identical to other relays; it is simply started first and listed as a peer
for new servers.

Minimal join steps for a new relay:

1) Start or identify a seed relay (public IP/domain).
2) Configure the new relay with:
   - `FEDERATION_PEERS` = comma-separated seed URLs
   - `FEDERATION_SYNC_GIDS` = gids you want to sync
   - `FEDERATION_PUBLIC_TOKEN` for join + handshake (rotated token required for sync)
   - mTLS certs (optional, if enabled)
3) Start the relay; it will sync and store cursors for each peer/gid.

Example env:

```
FEDERATION_PEERS=https://peer-a.example.org,https://peer-b.example.org
FEDERATION_SYNC_GIDS=Z29vZGd123,Z29vZGd456
FEDERATION_PUBLIC_TOKEN=shared-public-token
FEDERATION_SELF_URL=https://relay.example.org
```

Notes:
- Keep 1–2 seeds online for reliability and bootstrap.
- New relays can join via any reachable peer, not only the original seed.
- After join, relays use stored cursors to resume sync even if a peer goes offline.
- Rotated tokens from handshake are required for federation fetch/ingest and heartbeat.
- Recommended connectivity bounds: **min 2 peers**, **max 10 peers** per relay for stability.
