# Relay Deployment Tests

## 1. Current installation acceptance scope

Use the [canonical production guide](../../server/relay/docs/relay_production_guide.md) for operator commands. The accepted baseline uses a standalone package, not the development Compose topology. PeerMesh remains experimental.

From the source repository root on an isolated development/test machine:

```bash
./server/relay/tests/test-standalone-package.sh
sudo ./server/relay/tests/test-production-provision.sh "$USER"
sudo ./server/relay/tests/test-production-operations.sh "$USER"
sudo ./server/relay/tests/test-remote-deployment.sh "$USER"
```

Run the privileged test scripts with an existing non-root test operator. These are regression suites, including mocks; they are not a substitute for a real installation or remote update. Do not run them against a live installation. Review the scripts and prerequisites before use.

## 2. Practical acceptance matrix

| Check | Expected | Baseline evidence (2026-12-04) |
| --- | --- | --- |
| Package allowlist and executable modes | No runtime files or credentials | Local regression PASS |
| Provision and Admin credential operations | Correct owner/modes, interactive setup/reset/recovery | Local acceptance PASS |
| Runtime and database | Non-root 20002:20002, healthy internal PostgreSQL, release migrations (17 in accepted baseline) | Local and VPS fresh install PASS |
| Stop/start | Named volume and operator state preserved | Local acceptance PASS |
| Backup and restore drill | Checksum verified, disposable DB removed, live database preserved | Local acceptance PASS |
| Optional backup profile | Immediate backup and healthy service | Local startup PASS; long-running schedule/retention pending |
| Local package update | Pre-update backup; existing volume, data, `.env` and credentials preserved | Local acceptance PASS |
| Remote inspection and fresh SSH deploy | Safe state detection, staged upload/setup, clean staging | VPS PASS |
| Ordinary remote SSH update | Safe update with backup and preservation checks | Mock PASS; live VPS pending (planned for Managed Relay task) |
| Public HTTPS and Admin login | Health/readiness where exposed, successful Admin login | VPS/browser PASS |
| Other services | Registry and website unaffected | VPS/browser PASS |
| Registry visibility | Not required for fresh install; integration flags disabled | VPS PASS for disabled flags only |
| Legacy/pending or conflicting installation | Reject without modification; no adoption flow | Regression PASS |

For new releases, repeat the relevant tests and record actual results. Do not infer network/protocol acceptance from installation health. For a live update, verify pre-update backup, project/volume identity, persistent state, unchanged operator configuration/credentials, runtime health and staging cleanup. Do not add test data to a production database without authorization.

## 3. Existing development and advanced test references

The following scripts were documented in the earlier deployment guide. Retained for development and future validation; they are **not** current standalone production acceptance or instructions to run on a live host. Review prerequisites and compatibility before running on an isolated test system. Systemd, logrotate, Helm and the metrics profile have not been revalidated as part of this installation task. Ingest/fetch smoke checks require appropriate test credentials and network protocol setup, which are separate acceptance tasks.

| Scope | Script (under `server/relay/scripts/`) | Historical expected checks |
| --- | --- | --- |
| Compose profiles | `run-compose-profiles-tests.sh` (or `--dev`) | `compose_profiles_multi`, `compose_profiles_metrics`, `compose_prometheus_config` |
| systemd/logrotate | `run-systemd-logrotate-tests.sh` | `systemd_unit_valid`, `logrotate_valid` |
| Helm | `run-helm-chart-tests.sh` | `helm_chart_metadata`, `helm_chart_values`, `helm_chart_deployment`, `helm_chart_service` |
| API smoke | `run-smoke-tests.sh` | `smoke_healthz`, `smoke_readyz`, `smoke_ingest`, `smoke_fetch` |

See [Relay QA checklist](../server/relay_qa_checklist.md) for additional tests outside installation acceptance.
