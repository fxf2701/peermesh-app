# Production Backup Automation Test Notes

## Current Docker-only backup baseline (2026-12-04)

Manual PostgreSQL backup, checksum verification, disposable-database restore drill and the initial backup from the optional `backup` Compose profile passed local acceptance. Long-running periodic scheduling and retention remain untested; live VPS backup/restore-drill acceptance is still pending. Full disaster recovery and off-host backup are separate procedures.

Use the [canonical production guide](../../../server/relay/docs/relay_production_guide.md) and [backup runbook](../../../server/relay/docs/relay_backup_restore_runbook.md). From the installed package root as the authorized operator, with PostgreSQL running:

```bash
./tools/backup-production.sh backup
# Substitute the actual dump basename reported above:
./tools/backup-production.sh restore-drill relay_TIMESTAMP_SUFFIX.dump
```

For optional automatic backup, start with `./start.sh --profiles backup --wait` (preserve any other intended profiles). The backup covers PostgreSQL only; separately protect configuration, credentials and runtime data. Same-host copies do not protect against host/disk loss. Never restore over the live database as part of a drill.

## Historical systemd/Kubernetes test notes

Status: not tested. The remaining sections document the earlier proposed VM and Kubernetes tests, not approved instructions for the current standalone production installation. Revalidate separately before use.

## Why not tested

- Requires a VM with systemd or a Kubernetes cluster to validate timers/CronJobs.
- Not available in the current dev environment.

## Preconditions

- A Postgres instance reachable via `DATABASE_URL`.
- Backup scripts present under `server/relay/scripts/`.
- Sufficient storage at `/var/backups/relay` (or configured path).

## Systemd test (VM)

1) Install units:

```bash
sudo cp server/relay/config/relay-backup.service /etc/systemd/system/disaster-app-relay-backup.service
sudo cp server/relay/config/relay-backup.timer /etc/systemd/system/disaster-app-relay-backup.timer
sudo systemctl daemon-reload
sudo systemctl enable --now disaster-app-relay-backup.timer
```

2) Smoke test:

```bash
sudo systemctl start disaster-app-relay-backup.service
systemctl status disaster-app-relay-backup.service --no-pager
ls -l /var/backups/relay
```

## Kubernetes test

1) Apply CronJob:

```bash
kubectl apply -f server/relay/config/relay-backup-cronjob.yaml
```

2) Smoke test:

```bash
kubectl create job --from=cronjob/relay-db-backup relay-db-backup-smoke
kubectl logs job/relay-db-backup-smoke
```
