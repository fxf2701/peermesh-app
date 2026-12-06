# Registry Installation & Operation Guide

**Scope:** PeerMesh Registry Server — standalone Docker production deployment.

**Acceptance baseline:** 2026-12-03, existing PeerMesh production VPS. This guide documents the current `server/registry` scripts and the installation and operational checks performed on that VPS. Local development/simulation and Relay deployment are separate workflows.

## 1. Production operating model

Registry runs independently of Relay. Docker and Docker Compose run on the VPS; Node.js/npm are **not required on the VPS host**. Node.js is required on the Development machine for standalone packaging. The runtime and administrative Node.js utilities execute inside Docker. Development server tests and preview now use Docker-only workflows ([testing](registry_docker_testing.md), [Portal runbook](registry_operator_portal_runbook.md)). Standalone packaging still invokes host Node in `tools/package-standalone.sh`; converting that legacy step is outstanding, not part of E1-C. Do not remove the packaging prerequisite until that work is accepted.

| Role / component | Production setting |
| --- | --- |
| Development repository | `~/projects/peermesh-app` |
| Deployment SSH account | `root` |
| Host operator / source owner | `peermesh` / `peermesh:peermesh` |
| Registry installation directory | `/home/peermesh/apps/peermesh/server/registry` |
| Registry container / image | `peermesh-registry` / `registry-registry` (current Compose project) |
| Runtime identity | UID/GID `20001:20001` |
| Runtime / utility base image | `node:22-slim` |
| Docker network | External `peermesh-net` |
| Container port / VPS bind | `8080` / `127.0.0.1:8090` |
| HTTPS endpoint | `https://registry.peermesh.app` |
| Reverse proxy | Host-level Caddy |
| Admin access | Authorized Tailscale connection plus application login |

The `peermesh` account is a trusted operator with Docker Engine access. Docker access can confer root-equivalent privileges; this operating model is not a security boundary between `peermesh` and host root. Image builds through the production deployment workflow are performed as root; ordinary start/stop and password management use `peermesh`.

### Production filesystem

All paths in the left column below are relative to the VPS installation directory unless absolute.

| Path | Owner | Mode / purpose |
| --- | --- | --- |
| Installation directory | `peermesh:peermesh` | `0755` on accepted installation |
| Source and scripts | `peermesh:peermesh` | Source; executable shell entrypoints |
| `.env` | `peermesh:peermesh` | `0600`; persistent production configuration |
| `config/` | `peermesh:peermesh` | `0755`; persistent configuration mount |
| `data/` | `20001:20001` | `0700`; persistent SQLite directory |
| `/opt/peermesh` | `root:root` | Trusted parent; created as `0755` if absent |
| `/opt/peermesh/secrets` | `root:root` | `0700` |
| `/opt/peermesh/secrets/registry-admin-credentials.json` | `20001:20001` | `0400`; single-link regular file |

The default database is `data/registry.sqlite` on the host (`/app/data/registry.sqlite` in the container). The Admin credential is mounted as **one read-only file** at `/run/peermesh-secrets/registry-admin-credentials.json`. Do not replace this with a directory mount. Use the current `docker-compose.yml`, not the older `docker-compose.yml.example`, whose credentials mount differs.

Do not run recursive `chown` or `chmod` on the Registry installation or `/opt/peermesh`. Numeric ownership of runtime files is intentional; an unmapped host UID may appear as `UNKNOWN` in `stat`.

## 2. Prerequisites

### 2.1 Development machine

Use the complete source checkout, including the shared modules outside `server/registry`:

- `server/admin-credential-tools.js`
- `server/admin-password-policy.js`

The standalone packager copies these into the deployed `shared/` directory and rewrites the corresponding imports. A raw Registry-only archive is not a complete deployment input.

From Development:

```bash
cd ~/projects/peermesh-app
command -v node ssh rsync realpath
node --version
test -f server/admin-credential-tools.js
test -f server/admin-password-policy.js
```

Use an interactive terminal for first installation. Configure trusted SSH access to the VPS as root. Do not bypass host-key verification.

### 2.2 VPS prerequisites

Before deploying, provision a Linux VPS with working Docker Engine, Compose plugin, `rsync`, standard GNU filesystem utilities and `runuser`. The `peermesh` user must already exist, have primary group `peermesh`, have a nonzero UID other than 20001, and be able to use Docker and Compose. These prerequisites are checked, not installed, by `deploy.sh` / `setup-production.sh`.

On the VPS as root:

```bash
id peermesh
id -gn peermesh
command -v docker rsync stat install find mktemp runuser

docker info >/dev/null && docker compose version
runuser -u peermesh -- docker info >/dev/null &&
  runuser -u peermesh -- docker compose version
```

For a new dedicated host where the account does not exist, create it according to the host's account policy and grant the trusted operator Docker access before proceeding. Account creation and Docker installation are host provisioning tasks, not part of the tested Registry installer. Existing host accounts need not be recreated.

The installer prepares `node:22-slim` if the utility image is absent and creates `peermesh-net` if missing. Network/image preparation requires the corresponding Docker access and, if images/dependencies are not cached, access to the required registries. DNS, Caddy, HTTPS, Tailscale and firewall policy are configured separately; see the [Admin Operator Guide](registry_admin_operator_guide.md#production-access-posture).

### 2.3 Deployment target configuration

On Development, update only the Registry deployment entries in `server/.env.dev`; retain other services' settings. Example (substitute your actual VPS host):

```dotenv
REGISTRY_DEPLOY_USER=root
REGISTRY_DEPLOY_HOST=YOUR_VPS_HOST
REGISTRY_DEPLOY_PORT=22
REGISTRY_DEPLOY_PATH=/home/peermesh/apps/peermesh/server/registry
REGISTRY_DEPLOY_HEALTHCHECK_CMD=curl -fsS http://127.0.0.1:8090/healthz
```

`REGISTRY_DEPLOY_POST_SYNC_CMD` is legacy and ignored; it is not needed. The optional health-check command runs only when `--health-check` is supplied. The standard deployment already checks Docker health.

`server/.env.dev` is local deployment configuration, not the Registry production `.env`.

## 3. Fresh installation

**Do not use fresh installation as an upgrade or a repair of a live Registry.** A fresh installation creates a new SQLite database, new signing secrets and new Admin credentials. It does not import prior Registry state.

The deployment target may be absent, empty or contain a recognized synchronized Registry package. For fresh mode there must be no target `.env`, `data/`, `config/`, existing Registry credential file or existing `peermesh-registry` container. The installation path must not use symlinks or untrusted directory ownership. The shared secrets parent may already exist with compliant permissions.

For a replacement of an older incompatible installation, plan downtime and preserve the old installation, credentials, database, image and configuration in a protected rollback location first. Do not delete or overwrite old production state to satisfy these checks. Do not move the entire shared secrets directory if other services depend on it.

### 3.1 Read-only deployment validation

On Development:

```bash
cd ~/projects/peermesh-app
./server/registry/deploy.sh --dry-run
```

Expected: `[DRY RUN] Remote validation passed` and `Mode: install`. Dry-run builds a temporary local standalone package and checks remote prerequisites/state; it does not write remote files or perform an actual rsync file-by-file preview.

### 3.2 Install and start

On Development, in an interactive terminal:

```bash
./server/registry/deploy.sh
```

The workflow:

1. Packages Registry and shared dependencies locally, excluding local runtime state.
2. Validates remote privileges and installation state, then synchronizes the package with owner `peermesh:peermesh`.
3. Runs `tools/setup-production.sh` with root privileges; prepares the utility image, external network and production filesystem.
4. Creates `.env` from `.env.example`, generates three independent 32-byte random hexadecimal secrets, and prompts for the new Admin password and confirmation. The username is `admin`; the credential is finalized to UID/GID 20001 and mode `0400`.
5. Builds the Registry image as root, then calls `start.sh` as `peermesh`. Startup validates Compose configuration and credentials, and verifies that the runtime UID can read the credentials before starting the service.
6. Polls container health (up to 30 attempts at three-second intervals); reports successful deployment only when healthy.

Expected completion messages:

```text
[SETUP PASS] Registry container is healthy
[SETUP PASS] Deployment completed: install
[DEPLOY PASS] Deployment operation completed
```

Do not enter passwords on the command line or copy secret contents into logs. The generator writes secret values into the protected `.env` without printing them to the terminal.

### 3.3 First-start verification

On the VPS as root:

```bash
cd /home/peermesh/apps/peermesh/server/registry

docker ps --filter name=peermesh-registry
curl -fsS http://127.0.0.1:8090/healthz; echo
docker exec peermesh-registry id
stat -c '%U:%G (%u:%g) %a %n' \
  . .env config data /opt/peermesh/secrets \
  /opt/peermesh/secrets/registry-admin-credentials.json
```

Expected: container `healthy`, loopback port `127.0.0.1:8090->8080/tcp`, health body `{"status":"ok","role":"registry"}`, runtime UID/GID 20001 and ownership/modes as in section 1.

`GET /readyz` additionally checks basic SQLite access; the current source implements it, although the recorded operational acceptance used `/healthz`:

```bash
curl -fsS http://127.0.0.1:8090/readyz; echo
```

Expected response from the source: `{"status":"ok","db":"ok"}`. Neither health nor readiness proves successful Registry–Relay integration or complete DB integrity.

## 4. Network access and Admin login

The accepted production posture is public Registry API/health access with Admin access restricted by the existing host-level Caddy/Tailscale policy. Registry itself is not directly exposed on a public VPS port.

From a device using public DNS and no Tailscale connection, open `https://registry.peermesh.app/healthz`. It must return HTTP 200. Public `GET /admin` must return HTTP 403. From the authorized operator device, connect Tailscale, use the configured private route to the hostname, open `https://registry.peermesh.app/admin`, log in as `admin`, and log out.

The Development laptop in the acceptance environment is intentionally configured to resolve/reach this hostname via the VPS Tailscale address. With Tailscale off, even `/healthz` may be unreachable from that laptop. This does not imply a public endpoint outage. Use another device on public DNS or force the public IP for a diagnostic check without altering DNS or disabling TLS verification:

```bash
DOMAIN=registry.peermesh.app
PUBLIC_IP=YOUR_VPS_PUBLIC_IPV4
for ENDPOINT in /healthz /admin; do
  printf '%s: ' "$ENDPOINT"
  curl -sS --max-time 10 \
    --resolve "$DOMAIN:443:$PUBLIC_IP" \
    -o /dev/null -w '%{http_code}\n' "https://$DOMAIN$ENDPOINT"
done
```

Expected `200` and `403`. This test bypasses DNS, so use a normal public client as well to verify public DNS. The real production test returned these codes and another device reached `/healthz` normally.

`GET /` redirects to `/admin` (302); it is not a public health endpoint. The source does not define the same redirect for HEAD, so use GET when diagnosing it.

For a new proxy configuration, restrict both canonical Admin paths (`/admin`, `/admin/*`) and legacy aliases (`/registry/admin`, `/registry/admin/*`), including their API paths. The current application normalizes legacy Admin routes. The existing live policy was tested on `/admin`, not exhaustively on every Admin/legacy API path; no change to the accepted Caddy configuration is made by this guide. See the [Admin Operator Guide](registry_admin_operator_guide.md#recommended-tailscale-setup-for-registry-admin) for illustrative configuration.

## 5. Daily service operation

On the VPS, switch to the operator account if currently logged in as root:

```bash
su - peermesh
```

Run the following in the resulting operator shell (separate command block, because `su -` opens a new login shell):

```bash
cd ~/apps/peermesh/server/registry
whoami
pwd
```

### Status and logs

```bash
docker ps --filter name=peermesh-registry
curl -fsS http://127.0.0.1:8090/healthz; echo
docker logs --tail 50 peermesh-registry
```

For governance and daily review tasks, see the [Admin Operator Guide](registry_admin_operator_guide.md) and [Admin UI Guide](registry_admin_ui_guide.md).

### Stop

```bash
./stop.sh
docker ps -a --filter name=peermesh-registry
```

The script runs Compose down, removing the Registry container. The bind-mounted configuration and data remain; the shared external Docker network is not removed. Do not use `--volumes` for ordinary maintenance. Stop causes temporary Registry unavailability.

### Start

```bash
./start.sh
```

Expected: `[PREFLIGHT PASS] Registry production configuration`, `[RUNTIME PASS] Admin credentials readable`, then container startup. Unlike `deploy.sh`, `start.sh` returns after Compose starts the container, not after the health check succeeds. A request immediately after startup may encounter a connection reset while the application initializes.

After startup, check:

```bash
docker ps --filter name=peermesh-registry
curl -fsS http://127.0.0.1:8090/healthz; echo
```

If not ready, check again after initialization and inspect logs if the failure persists. A successful Compose startup alone is not a successful health check.

### Restart

Run `./stop.sh && ./start.sh` as `peermesh` and verify health as above. The stop/start sequence was accepted on the live VPS. When reloading an atomically replaced credential file or applying configuration, `./start.sh --force-recreate` explicitly recreates the container and its bind mounts. Password utilities perform this automatically. Do not rely on `docker restart` to reload a replaced file or changed environment configuration.

`./start.sh --build` is root-only; use the Development deployment workflow for normal image rebuilds. Do not use `server/start.sh` or `server/stop.sh`, which belong to development/simulation.

## 6. Admin password management

Run these commands in the standalone VPS installation as `peermesh` in an interactive terminal. They use a temporary Docker utility container, not host Node.js/npm. They require an existing valid credential file; recovery is a forgotten-password operation, not reconstruction of a missing or corrupt credential file.

### 6.1 Reset — current password known

```bash
./tools/production-node.sh reset
```

Enter the current password, then the new password and confirmation. The script verifies the old password, writes the new scrypt hash atomically and recreates Registry automatically through `start.sh --force-recreate`.

### 6.2 Recover — current password forgotten

```bash
./tools/production-node.sh recover
```

Review the service name, credential path and username. Type `RECOVER` when prompted, then enter the new password and confirmation. No current password is required; this relies on trusted host operator access. The utility recreates only Registry after the credential is replaced.

Both operations may print `[ACTION REQUIRED] Restart ...` from the underlying JS script. The wrapper then performs that action automatically; if subsequent startup succeeds, no additional manual restart is required.

After either operation, wait for readiness, then verify `/healthz` and log in through Tailscale using the new password. Check rejection of the old password and invalidation of any previously active session as part of a full credential rotation check. New-password login after both operations was accepted; old-password rejection and old-session invalidation were not separately recorded. Source uses process-local sessions, which are discarded when the Registry process is recreated.

If the credential update succeeds but startup fails, do not repeat the password operation blindly: the new credential may already be stored. Diagnose startup and preflight; after resolving the cause, use `./start.sh --force-recreate` to reload the finalized credential. Keep credential metadata unchanged. Do not manually edit credential JSON or use password hashes in shell arguments.

## 7. Redeployment (normal updates)

Before a production update, follow the [SQLite Backup and Restore Runbook](registry_sqlite_backup_restore_runbook.md) and retain the previous source/image and configuration needed for rollback. Schedule a maintenance window where appropriate; startup may migrate the SQLite schema. The deployment script is not a backup or rollback tool.

On Development:

```bash
cd ~/projects/peermesh-app
./server/registry/deploy.sh --dry-run
```

Expected mode: `update`. If it reports `install` or rejects the state unexpectedly, stop and investigate the target before proceeding.

```bash
./server/registry/deploy.sh
```

The normal update preserves production `.env`, `config/`, `data/` and the separate Admin credentials. It does not regenerate secrets or ask for the Admin password. It synchronizes source, builds the image as root and starts Registry as `peermesh`, then checks container health. The normal successful completion is:

```text
[SETUP PASS] Registry container is healthy
[SETUP PASS] Deployment completed: update
[DEPLOY PASS] Deployment operation completed
```

No source edits or manual VPS intervention were needed for the accepted redeploy. Rsync timestamp-only entries such as `<f..t......` can occur because standalone packaging recreates shared files; they are not an indication that production runtime state was replaced.

### 7.1 Post-deployment checks

Check health and Admin login with the existing password. For a real upgrade, verify a known relay record, trust/status, policy/revocation feeds, audit history and other affected business functions. A green container health check alone is insufficient for those checks.

### 7.2 Optional persistence verification (accepted test procedure)

Use this procedure for installation tooling acceptance or suspected state loss, not as a mandatory repeat test on every update. It records file fingerprints without printing production secrets. This is **not a database backup**.

On VPS as root, **before** deployment:

```bash
bash <<'BASH'
set -eu
umask 077
test "$(id -u)" -eq 0
cd /home/peermesh/apps/peermesh/server/registry
sha256sum .env /opt/peermesh/secrets/registry-admin-credentials.json \
  > /root/registry-redeploy-check.sha256
stat -c '%d:%i %n' data/registry.sqlite \
  > /root/registry-redeploy-check.db
ls -l /root/registry-redeploy-check.sha256 /root/registry-redeploy-check.db
sha256sum -c /root/registry-redeploy-check.sha256
echo 'PASS: Baseline recorded and verified'
BASH
```

Verify the baseline exists before running the update from Development. After deployment, on VPS as root:

```bash
bash <<'BASH'
set -eu
cd /home/peermesh/apps/peermesh/server/registry
sha256sum -c /root/registry-redeploy-check.sha256
stat -c '%d:%i %n' data/registry.sqlite | diff - /root/registry-redeploy-check.db
echo 'PASS: Existing database file preserved'
curl -fsS http://127.0.0.1:8090/healthz; echo
echo 'PASS: Redeployment persistence checks completed'
BASH
```

The accepted test returned `OK` for both checksum entries, matching database device/inode, and healthy Registry. This proves the configuration and credential file bytes were unchanged and the database file identity was preserved, not that all database rows remained identical. Keep these check files protected; they are not usable as restore artifacts.

### 7.3 Additional deployment modes

| Command option | Effect |
| --- | --- |
| `--dry-run` | Local packaging and remote state validation; no remote changes |
| `--sync-only` | Synchronize standalone source without setup/start |
| `--apply-only` | Run setup on an already synchronized package |
| `--apply` | Alias for normal full deployment |
| `--health-check` | Run an additional configured health check after the selected operation |
| `--port PORT`, `--remote PATH` | Override SSH port / remote directory |
| `--delete` | Delete obsolete non-excluded files; avoid for routine deployment |
| `--help` | Show usage |

The normal full deployment is preferred. Split modes and overrides are documented from source, not separately accepted in all combinations on the live VPS. `deploy.sh` runs on Development; it is intentionally omitted from the synchronized package. `tools/setup-production.sh` runs on the VPS as root and requires a complete standalone package. It is normally invoked by deployment, not manually.

## 8. Production state and Relay integration

The default `.env` values include `HOST=0.0.0.0`, `PORT=8080`, `REGISTRY_HOST_PORT=8090`, `REGISTRY_BIND_IP=127.0.0.1`, `REGISTRY_DB_PATH=/app/data/registry.sqlite`, `REGISTRY_REQUIRE_SIGNATURE=1`, `REGISTRY_ADMIN_ALLOW_PLAINTEXT_PASSWORD=0` and `REGISTRY_ADMIN_SESSION_TTL_SECONDS=28800` (8 hours). File-backed Admin credentials are the accepted production mode.

The three generated secrets are:

- `REGISTRY_SHARED_SECRET`
- `REGISTRY_FEDERATION_SESSION_SIGNING_SECRET`
- `REGISTRY_CLIENT_ACCESS_GRANT_SIGNING_SECRET`

Treat `.env`, credential files, database backups and onboarding bundles as sensitive. Keep secret values outside Git, shared logs and ordinary source archives. The production environment is operator-managed, not copied from Development. To apply an intentional `.env` change, coordinate the affected services and recreate Registry with `./start.sh --force-recreate`, then verify health. Do not regenerate the three secrets during normal deployment or password reset/recovery.

A fresh Registry installation creates new keys and an empty initial database rather than inheriting previous Relay trust/session state. The existing Relay was observed using different values for all three secrets after the fresh Registry installation. The agreed approach is for the operator to update Relay separately to match the **new** Registry keys; do not restore old Registry keys just to clear authentication failures. Use the documented authenticated onboarding bundle workflow when appropriate, or the operator's secure secret transfer mechanism. Review relay registration, trust and policy state on the new Registry before validating managed flows.

Registry `/healthz` returning 200 does not prove signed heartbeat, federation session issuance or client grant validation works. Registry–Relay integration is a separate acceptance activity. For later coordinated federation-key rotation see the [Signing Key Rotation Runbook](registry_federation_session_signing_key_rotation_runbook.md).

## 9. Troubleshooting and rollback

| Symptom | Action |
| --- | --- |
| `./start.sh` or `./stop.sh`: no such file | Check `whoami` and `pwd`; after `su - peermesh`, enter the installation directory in the new shell. |
| Build fails reading `data/` | Use the current deployment workflow (root image build, then operator startup). Do not loosen `data/` permissions. |
| `Ambiguous installation state`, missing credentials or invalid metadata | Inspect the state as root and preserve existing files. The installer deliberately refuses incomplete/incompatible state; there is no general automatic partial-install repair. |
| Missing standalone shared modules | Use the full Development checkout and normal packaging/deployment, not raw Registry-only rsync or direct host Node.js scripts. |
| Production preflight fails | Inspect the actual Compose file and credential metadata as root. Keep the exact read-only file bind mount, signatures enabled and plaintext disabled. Avoid printing resolved Compose config or `.env`. |
| `start.sh` returns, immediate curl fails | Check whether container health is still `starting`; retry after initialization. If persistent, inspect logs and container state. |
| Password changed but startup failed | Resolve startup failure and force recreation; do not assume the old password remains active on disk. |
| `/healthz` unavailable from operator laptop with Tailscale off | Check local resolution and test from public DNS / another device. Do not change Caddy merely for a private-route laptop failure. |
| Public `/admin` gives 403 | Expected. Enable the authorized Tailscale route for Admin access. |
| Signed Relay requests fail after fresh install | Verify coordinated Registry/Relay secrets and registration/trust state; do not weaken signature enforcement. |
| Persistence baseline files missing | No comparison is possible. Verify baseline creation before an intended repeat update; missing files alone are not evidence of deployment data loss. |

For a failed deployment, retain the exact error and inspect `docker ps -a`, `docker logs --tail 100 peermesh-registry` (if the container exists) and `docker inspect --format '{{.State.Health.Status}}' peermesh-registry` (if health is configured). Do not dump full inspect/Compose output into shared logs because it can contain environment secrets.

If a failed first install reached finalized credentials and a valid configuration, a subsequent normal deployment may detect `update` and resume, as happened during acceptance. If it failed earlier and left partial state, do not force a fresh install, delete files or bypass validation. Preserve the state and determine the recovery procedure appropriate to the failure.

For a rollback, use the protected previous release/image and compatible state backup, following the [SQLite Backup and Restore Runbook](registry_sqlite_backup_restore_runbook.md) and [schema rollback guidance](registry_admin_operator_guide.md#15-deployment-rollback-checks-for-schema-auto-migration). Do not assume an older binary is compatible with a migrated DB. Stop Registry before restoring SQLite files and preserve the current state first. Full backup/restore was not exercised in the accepted deployment; the old installation backup is retained separately. A successful persistence check is not a restore test.

## 10. Acceptance record — 2026-12-03

| Check | Recorded result |
| --- | --- |
| Fresh installation | Successful across two runs (initial build permission issue corrected, then setup resumed in update mode) |
| Docker-only VPS runtime/utility model | PASS |
| Operator and filesystem/runtime identity | PASS |
| Startup preflight and runtime credential read | PASS |
| Public health and blocked public `/admin` | PASS |
| Admin access over Tailscale; login/logout | PASS |
| Operator stop/start and subsequent health | PASS |
| Reset and Recovery; new-password login after each | PASS |
| Full redeployment in update mode | PASS |
| `.env` and Admin credential checksums unchanged | PASS |
| SQLite database file device/inode unchanged | PASS |

Acceptance boundaries: fresh installation with the corrected build flow has not been rerun end-to-end in one uninterrupted command on a clean target; full SQLite content comparison, a restore drill, explicit rejection of old passwords/session invalidation, exhaustive proxy-path checks and Registry–Relay integration have not been separately recorded. The observed Registry installation and operation are accepted within the tested scope; these limitations are not instructions to repeat destructive installation or change working implementation.

## 11. Related documentation

- [Registry Operator Docs index](README.md)
- [Registry Admin Operator Guide](registry_admin_operator_guide.md)
- [Registry Admin UI Technical Guide](registry_admin_ui_guide.md)
- [SQLite Backup and Restore Runbook](registry_sqlite_backup_restore_runbook.md)
- [Federation Session Signing Key Rotation](registry_federation_session_signing_key_rotation_runbook.md)
- [Compromised Relay Session Incident Runbook](registry_compromised_relay_session_incident_runbook.md)
- [Policy Rollback Runbook](registry_policy_rollback_runbook.md)

Implementation references in the source checkout: `deploy.sh`, `start.sh`, `stop.sh`, `tools/package-standalone.sh`, `tools/setup-production.sh`, `tools/provision-production.sh`, `tools/production-node.sh`, `scripts/production-preflight.js`, `Dockerfile`, `docker-compose.yml` and `.env.example` under `server/registry/`.

## Managed Operator Portal — development-only release hold (E1-D)

Keep `REGISTRY_OPERATOR_API_ENABLED=0` (default) on the public Registry. Existing production deployment and Admin access remain unchanged. The local Portal and temporary registration/admission features are not an approved production service. E1-D.4 integrated Development acceptance passed on 2026-12-06; do not enable public enrollment. Read the [Operator Portal runbook](registry_operator_portal_runbook.md) for feature-gate behavior and preview. Before enabling, complete actual HTTPS reverse-proxy and trusted ingress validation, load/abuse testing, account lifecycle audit, supported account incident/recovery workflow, legacy Admin login/session hardening and SQLite account/registration/admission restore reconciliation, plus integrated enrollment and legacy export retirement. No production environment changes or preflight certification are made by this documentation checkpoint.
