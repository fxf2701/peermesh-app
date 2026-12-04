# NODE_OPERATOR_GUIDE.md

# Running a PeerMesh Relay Node

> This guide explains how to deploy and operate a PeerMesh relay node.
> Current installation and basic operations: [Relay production guide](../../server/relay/docs/relay_production_guide.md). The existing network sections are retained unchanged for later review; they are not installation steps or evidence of accepted network functionality. Do not use legacy shared-secret examples for third-party enrollment.

---

# 1. Deployment Types

PeerMesh supports multiple deployment models.

Common options:

- Home Relay (dynamic IP)
- Home Relay + Dynamic DNS
- VPS Relay
- Organization Relay

For deployment model selection see:

`RELAY_DEPLOYMENT_MODELS.md`

---

# 2. Requirements

Use Linux with rootful Docker Engine and Docker Compose, an existing non-root Docker operator, a dedicated absolute installation path with trusted parent directories, and sufficient storage for PostgreSQL and backups. One production Relay per host is the accepted baseline. Host Node.js, npm and PostgreSQL client are not required.

Build and transfer the standalone package or use `server/relay/deploy.sh` from the source machine. Follow the [production guide](../../server/relay/docs/relay_production_guide.md) for both paths, including provisioning, interactive Admin setup and preflight. The installed package has its own `.env`, Compose file, launchers and persistent directories; do not operate it as a development checkout. Relay defaults to `127.0.0.1:8080`; PostgreSQL has no published host port.

Development remains separate (`server/docker-compose.dev.yml`, `server/.env.dev`, `server/start.sh`, `server/stop.sh`). Registry has its own installation and operations documentation.

---

# 3. Endpoint Configuration

Relay operators may use:

- HTTPS domain
- Dynamic DNS hostname
- Public IP address

Preferred order:

1. HTTPS domain
2. Dynamic DNS hostname
3. Public IP address

Example domain:

```text
relay01.example.com
```

Enable HTTPS using:

* Nginx
* Caddy
* Traefik

---

# 4. Home Relay Networking

Home relay operators may need:

- router port forwarding
- firewall configuration
- dynamic DNS

Some ISPs may block inbound traffic or use CGNAT.

---

# 5. Registry Access

A relay may register with:

- official PeerMesh registry
- private organization registry
- self-hosted registry

Registry participation is optional.

Nodes may operate without registry participation.

Example registry URL if you opt in:

```env
REGISTRY_URL=https://registry.peermesh.app
```

---

# 6. Relay Configuration

Setup generates the local configuration and secrets and prompts for the Admin password. Do not copy development credentials or hand-create a replacement credential. The fresh configuration leaves Registry integration disabled. See the production guide for file ownership, permissions and safe configuration changes.

> The following optional network example is retained from the earlier guide for later review, not an accepted setup procedure. Do not distribute Registry-wide secrets.

Optional registry-managed mode:

```env
FEDERATION_SELF_ID=relay01

FEDERATION_SELF_URL=https://relay01.example.com

REGISTRY_HEARTBEAT_ENABLED=1

REGISTRY_URL=https://registry.peermesh.app

REGISTRY_SHARED_SECRET=replace-me

REGISTRY_ADVERTISED_ENDPOINT=https://relay01.example.com

REGISTRY_RELAY_REGION=US
```

---

# 7. Relay Trust Levels

Community Relay

- self-hosted
- self-registered

Verified Relay

- PeerMesh-issued identity certificate

Trusted Federation Relay

- approved for federation participation

Trust levels are defined by registry policy.

---

# 8. Relay Identity Certificates

Verified relays may receive a PeerMesh-issued relay identity certificate.

These certificates:

- establish relay identity
- support trust verification
- are not TLS certificates

TLS remains the responsibility of the relay operator.

---

# 9. Start the Node

From the installed package root as operator:

```bash
./start.sh --wait
./stop.sh
```

Use the commands as needed. Stop preserves the named database volume. Restart with the same intended profiles. For interactive password reset/recovery and log inspection, see the [Admin operator guide](../../server/relay/docs/relay_admin_operator_guide.md).

---

# 10. Verify Heartbeat

Check relay logs:

```bash
docker logs relay
```

Look for:

```text
registry_heartbeat_started
registry_heartbeat_ok
```

Heartbeat confirmation should appear before registry discovery succeeds.

---

# 11. Verify Relay Health

Check the configured local endpoint (`127.0.0.1:8080` by default):

```bash
curl -fsS http://127.0.0.1:8080/healthz
curl -fsS http://127.0.0.1:8080/readyz
```

Expected responses: `{"status":"ok"}` and `{"status":"ok","db":"ok"}`. Verify runtime ownership, database migrations and Admin login using the production guide. If a TLS reverse proxy is configured, verify the authorized HTTPS endpoint as well. A healthy installation does not establish network participation.

---

# 12. Verify Registry Registration

Check registry:

```bash
curl https://registry.peermesh.app/v1/registry/relays
```

Expected:

```json
{
  "relays":[
    {
      "relay_id":"relay01"
    }
  ]
}
```

---

# 13. Upgrading

Use staged package updates, not `git pull` or direct rsync to the live installation. Follow the [deployment and rollback runbook](../../server/relay/docs/relay_deploy_rollback_runbook.md). Updates require a pre-update database backup and preserve operator configuration, credentials and database volume. Live ordinary remote update is pending acceptance. Legacy/pending installations block ordinary deployment; no automatic rollback or adoption workflow is supported.

---

# 14. Backup

From the installed package root as operator:

```bash
./tools/backup-production.sh backup
# Substitute the exact dump basename returned by the backup command:
./tools/backup-production.sh restore-drill relay_TIMESTAMP_SUFFIX.dump
```

See the [backup and restore runbook](../../server/relay/docs/relay_backup_restore_runbook.md). The drill restores into a disposable database, not the live database. Protect configuration, credentials, runtime files and off-host copies separately; full live restore/disaster recovery is not part of the accepted basic workflow.

---

# 15. Troubleshooting

## Relay not appearing in registry

Check:

```bash
docker logs relay
```

Look for:

```text
registry_heartbeat_ok
```

---

## Registry returns empty relay list

Verify:

* REGISTRY_URL
* REGISTRY_SHARED_SECRET
* relay heartbeat logs

---

## Signature errors

Verify that:

```text
REGISTRY_SHARED_SECRET
```

matches the registry configuration.

---

## Home Relay Not Reachable

Verify:

- router port forwarding
- firewall rules
- public IP visibility
- ISP restrictions
- CGNAT usage

If CGNAT is present, inbound connections may not be possible without additional networking solutions.

---

## Dynamic DNS Issues

Verify:

- DNS resolution
- DDNS updater status
- registry advertised endpoint

Ensure that the advertised endpoint resolves to the current public IP.

---

# 16. Self-hosting Philosophy

Anyone may operate:

* public relay nodes
* private relay nodes
* organization-owned infrastructure

Participation in the official PeerMesh ecosystem is optional.

---

# 17. Summary

A PeerMesh relay node is a store-and-forward server that can optionally register with a registry service for discovery while remaining fully self-hostable.
