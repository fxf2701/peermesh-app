# PeerMesh Relay Deployment + Rollback Runbook

Use the [Relay Installation & Basic Operation Guide](relay_production_guide.md) for current Linux/Docker Compose production installation. This runbook covers ordinary updates; legacy adoption, Kubernetes and host-systemd deployments are not accepted by this task.

## 1. Before updating

- Record current release, operator, Compose project, named PostgreSQL volume, enabled profiles, and migration history. Confirm health/readiness, disk capacity, and an authorized maintenance window.
- Keep a protected copy of the current release, `.env`, credentials, operator configuration and runtime data. Verify a recent database backup with `./tools/backup-production.sh restore-drill BACKUP_BASENAME`. Keep recovery copies off-host as appropriate. Do not expose secrets.
- Review migration and protocol compatibility. Network protocol acceptance is separate.

## 2. Update

From the source repository:

```bash
./server/relay/deploy.sh --dry-run --operator peermesh
./server/relay/deploy.sh --operator peermesh
```

Use your actual operator. The first command must report `ready`. The second stages a standalone release remotely and calls `update-production.sh`. For a local update use a separate new package:

```bash
sudo /absolute/new/package/tools/update-production.sh /absolute/installed/relay
```

The utility checks project/volume identity and existing DB health, runs preflight, makes a PostgreSQL dump and checksum before applying manifest-based release synchronization, rebuilds, starts and waits for health. Active backup/metrics profiles are detected for restart. It preserves `.env`, Admin credentials, persistent state and existing operator configuration (schema/init/example files are release assets). It does not delete obsolete release files. Do not sync directly into live installation or use `--delete`. No automatic rollback or atomic release swap is provided.

## 3. Verify after update

Check `docker compose ps`, `/healthz`, `/readyz`, Admin login, runtime UID/GID, project and database volume, applied migrations, database persistence and relevant authorized client/protocol smoke tests. Local endpoints return `{"status":"ok"}` and `{"status":"ok","db":"ok"}`. Verify enabled profiles and unrelated services. Compare protected configuration/credential checksums locally without sharing secret contents. Check that the pre-update dump and checksum exist.

## 4. Failure and recovery

If update fails, stop further deployments and record the phase/error, container health and backup filename. Staging cleanup does not imply rollback. If failure occurred before synchronization, diagnose preflight or backup without changing runtime state. After synchronization, release files may be partially or fully updated even if startup fails. Preserve the database volume, marker, credentials and backups. Never rerun blindly, reinitialize, use `down -v`, or restore over the live database as a reflex.

Recover configuration or the previous reviewed release only after verifying schema compatibility and identifying exactly which changes occurred. A migration downgrade may destroy data; review the SQL and recovery plan separately. For database recovery, validate a dump into a separate disposable database first; a live restore needs a separate explicit plan and authorization. No automated live restore or rollback was accepted in this task. See [backup runbook](relay_backup_restore_runbook.md).

## 5. Acceptance status

RI-04A local package update/persistence and backup/restore-drill passed; RI-04C.2 live fresh SSH deployment passed. Remote-update orchestration was tested with mocks; live ordinary SSH update remains an outstanding acceptance test. Do not represent it as already accepted.

---

## Appendix: Deferred protocol verification references

The original protocol checks below are retained unchanged for later review. They are not installation acceptance steps.

## Request Signature Verification

Verify:

* signed ingest succeeds
* unsigned ingest is rejected (if enabled)

---

## Relay Protocol Smoke Test

Verify:

* POST /v1/events:ingest
* GET /v1/events:fetch

using valid signed requests.

---

## Federation Verification

If federation enabled:

Verify:

* peer connectivity
* federation heartbeat
* sync activity
* cursor advancement

---

## Registry Verification

If registry enabled:

Verify:

* heartbeat success
* relay visible in registry
* trust level unchanged
* status active

---
