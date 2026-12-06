# Registry SQLite Backup and Restore Runbook

This runbook covers backup and restore procedures for the Registry SQLite
database configured by `REGISTRY_DB_PATH`.

Typical default path:

- local/container default: `/app/data/registry.sqlite`

Use this runbook together with:

- `registry_admin_operator_guide.md`
- `registry_policy_rollback_runbook.md`
- `registry_compromised_relay_session_incident_runbook.md`

## 1. Backup Scope

The registry SQLite database contains:

- relay directory state
- trust/status/federation flags
- certificates
- audit history
- persisted policy feed
- persisted revocation feed
- federation session state
- client access grant state
- client abuse report state
- Operator Accounts, session digests, recovery code digests/generations and rate-limit buckets (E1-A/E1-B; sensitive even with hashing)

Registry backup is service-level. It is not a row-level export mechanism. Include the entire consistent DB and its necessary WAL companions, not just operator tables. Treat all backups as sensitive; restrict access, encrypt stored/transferred backups, record provenance and avoid logs of credential rows. A successful SQLite restore alone is not safe credential recovery.

## 2. When to Take a Backup

Recommended timing:

- before every registry deployment
- before policy or revocation maintenance windows
- before schema-moving releases
- before credential or signing-secret rotation windows
- on a regular production schedule

Minimum expectation:

- keep at least one fresh pre-deploy backup
- keep at least one recent known-good restore candidate

## 3. Recommended Backup Method

Preferred baseline:

1. Stop the registry service for a short maintenance window.
2. Copy the SQLite DB file.
3. If SQLite WAL mode has produced adjacent files, copy:
   - `registry.sqlite-wal`
   - `registry.sqlite-shm`
4. Store the backup outside the active registry working directory.
5. Record:
   - backup timestamp
   - application commit/tag
   - source DB path
   - operator who took the backup

Example (after clean stop, with actual paths substituted and a restricted backup directory already prepared):

```bash
(
    set -e
    umask 077
    source_db=/path/to/registry.sqlite
    backup_dir=/safe-backups
    stamp=$(date -u +"%Y%m%dT%H%M%SZ")
    target="$backup_dir/registry_${stamp}.sqlite"
    test ! -e "$target"
    cp -- "$source_db" "$target"
    for suffix in -wal -shm; do
        if [ -f "$source_db$suffix" ]; then
            cp -- "$source_db$suffix" "$target$suffix"
        fi
    done
)
```

Use one timestamp for the entire stopped snapshot. A failed copy is not a valid backup; verify the complete set before relying on it. Encrypt and retain it according to the approved backup policy.

## 3.1 Maintenance Window Checklist

Use this checklist before any registry deployment or rollback that may touch the
SQLite schema, policy state, revocation state, or signing/admin credentials.

Before the window:

1. Confirm a fresh backup destination exists and has free space.
2. Confirm the current `REGISTRY_DB_PATH` on the target host/container mount.
3. Record:
   - current registry image/tag or commit
   - active env/config source
   - operator starting the window
   - planned rollback point
4. Confirm a known-good restore candidate already exists.
5. Announce a short operator maintenance window if other admins depend on the service.

During the window:

1. Stop the registry service cleanly.
2. Copy the SQLite DB file and any `-wal` / `-shm` companions.
3. Label the backup as the pre-change snapshot for that deploy/rollback.
4. Apply the deployment, rollback, or other change.
5. Start the registry service and complete the post-change verification checklist.

After the window:

1. Verify `/healthz` and `/readyz`.
2. Verify admin login.
3. Verify relay directory, policy feed, revocation feed, and federation sessions.
4. Record the result of the maintenance window and the exact backup path kept for rollback.
5. If verification fails, stop and assess the pre-change snapshot; restore only under the security hold below. Do not resume affected traffic based solely on health checks.

## 4. Container Example

If the registry runs in Docker and the DB file is mounted on the host:

1. stop the registry container
2. copy the mounted SQLite files from the host path
3. restart the registry container after the copy is complete

If the DB file is only inside the container filesystem, move to a host-mounted
data path before relying on backups.

## 5. Restore Procedure

1. Restrict affected traffic, keep Operator API disabled, and stop the registry service.
2. Preserve the current DB files in a temporary rollback location.
3. Restore the selected consistent backup set to `REGISTRY_DB_PATH` while stopped; move aside all existing DB/WAL/SHM files so stale companions cannot be mixed with the restored snapshot.
4. Ensure file ownership and permissions match the runtime user.
5. Start only in a controlled maintenance posture with Operator API disabled; do not reopen affected network traffic until security state is reconciled.
6. Verify:
   - `/healthz`
   - `/readyz`
   - admin login
   - relay directory
   - policy feed
   - revocation feed
   - federation sessions view

## 6. Minimal Restore Verification

Confirm at least:

- a known relay record is present
- expected trust/status fields are intact
- policy values match the intended restored snapshot
- revocation feed version matches the intended restored snapshot
- recent audit rows are readable
- admin login works with expected credentials

## 7. Safety Notes

- Prefer a short maintenance window over blind hot-copy assumptions unless you
  have separately validated a live SQLite backup method for this deployment.
- Use the maintenance-window checklist above for deployments, rollbacks, policy
  repair work, and signing/admin credential rotations that may require DB
  recovery.
- Keep backups outside the registry container working directory.
- Encrypt backups at rest if they leave the host or contain sensitive operator
  metadata.
- Do not treat this backup as a substitute for credential/signing-secret
  rotation procedures.
- Before any rollback to an older build, verify backup freshness and then use
  `registry_policy_rollback_runbook.md` and the schema rollback guidance in
  `registry_admin_operator_guide.md`.

## 8. Operator Account restore reconciliation — release blocker

A historical snapshot may resurrect previously revoked sessions, consumed/replaced recovery codes, old password hashes, suspended accounts and older rate-limit counters. It may also omit accounts created after the backup. Auth versions and recovery generations alone cannot distinguish rolled-back state. Revoking sessions alone is insufficient because old credentials can still log in or recover. Do not clear quotas as a shortcut.

For an Operator-bearing DB restore: keep `REGISTRY_OPERATOR_API_ENABLED=0` and prevent public access; preserve current DB and available authoritative post-backup evidence in restricted storage; inspect a separate restore candidate with compatible build, validate database integrity/schema, expected account state and legacy directory/policy/revocation state; never expose credential values in evidence. Reconcile account state, passwords/recovery generations, revoke stale sessions and prevent reuse of invalidated credentials, and review quota state against reliable evidence before resuming. If authoritative state is missing, fail closed. Maintain separate network revocation/membership reconciliation; no rollback to global secret export at future cutover.

There is currently no implemented, supported operator credential reconciliation utility, durable account lifecycle audit or individual Admin reset/suspension workflow sufficient to execute all these steps safely. This is a mandatory **hold**, not a tested restore procedure. Do not improvise SQL or advertise production readiness. Implement and rehearse an approved reconciliation procedure in isolated Docker before enabling public Operator accounts; record evidence and explicit release approval. Existing backup practice and Task 1 acceptance are not replaced by this gate.

## 9. Temporary registration and admission restore hold (E1-D)

The same Registry SQLite backup now includes `relay_registrations` and `relay_admission_policy`. Old snapshots may resurrect cancelled/expired challenge digests, old admission revisions/modes, quota counters and lost audit evidence. Expiry by current time alone does not establish that a restored challenge was never cancelled or consumed. Keep the Operator feature disabled and public access blocked until authoritative reconciliation also covers registration and admission state, in addition to §8 account state and network revocations. There is no supported reconciliation tool yet. Do not repair rows by ad hoc SQL or reopen enrollment because `quick_check` passes. Development preview Admin hash is a separate protected file in its local volume, not included in SQLite backup; use the documented Development password setup on a fresh volume. This does not change production credential provisioning.
