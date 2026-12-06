# Registry Operator Docs

This folder is the production entrypoint for Registry operators.

If you are operating a live Registry service, start in this folder instead of the root `docs/` directory.

Read in this order:

1. [Registry Installation & Operation Guide](registry_installation_operation_guide.md) — production installation, deployment, lifecycle and password management
2. `registry_admin_operator_guide.md`
3. `registry_admin_ui_guide.md`
4. `registry_sqlite_backup_restore_runbook.md`
5. `registry_federation_session_signing_key_rotation_runbook.md`
6. `registry_compromised_relay_session_incident_runbook.md`
7. `registry_policy_rollback_runbook.md`

Production deployment is initiated from Development using `server/registry/deploy.sh`. VPS installation path: `/home/peermesh/apps/peermesh/server/registry`. The VPS operator is `peermesh`; deployment uses root SSH. Node.js/npm are not required on the VPS host.

Production runtime files (paths relative to the deployed PeerMesh application directory):

* compose: `server/registry/docker-compose.yml`
* env: `server/registry/.env`
* start: `server/registry/start.sh`
* stop: `server/registry/stop.sh`
* password management: `server/registry/tools/production-node.sh` (`reset` / `recover`)
* Admin credential: `/opt/peermesh/secrets/registry-admin-credentials.json`

## Managed enrollment development (E1-A–E1-D)

Operator accounts, temporary Relay registration and admission policy APIs/UI are implemented in Development only, with the feature gate default off. E1-D.4 integrated Development acceptance passed on 2026-12-06 (27 headless suites, three Chromium groups, 10/10 integrated checks); signed authorization, verification, actual membership and legacy bundle removal remain pending. Do not enable the public feature yet. Registry Administrator and prospective Relay Operator are separate identities.

- [Operator Authentication API](registry_operator_auth_api.md) — implemented wire/security contract
- [Operator Portal guide](registry_operator_portal.md) — implemented routes, UI and security
- [Operator Portal runbook](registry_operator_portal_runbook.md) — local preview, account operations, release and recovery hold
- [Docker-only tests](registry_docker_testing.md) — headless and Chromium acceptance

Project-level design and contracts live in `docs/designs/` and `docs/contracts/` in the full checkout, not a prerequisite for reading standalone runbooks.

Use this folder for:

* daily Registry operations
* Admin UI usage
* maintenance windows
* rollback and incident response

Developer/local simulation is documented separately and should use:

* `server/docker-compose.dev.yml`
* `server/.env.dev`
* `server/start.sh`
* `server/stop.sh`
