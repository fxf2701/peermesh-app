# Backlog — Registry Introduction & Independent Relay Sessions

- Project: PeerMesh
- Recorded: 2026-12-03
- Status: Deferred — proposed architecture, not an approved protocol specification
- Current priority: Independent Relay installation, Docker-only operations and operator documentation
- Suggested repository location: `docs/backlogs/registry-introduction-and-relay-session-redesign.md`
- Related baseline: `5021c96` (repository inventory; archive equivalence not independently verified)
- Related findings: F-01–F-05 (Phase 1 Federation Trust & Credential Ownership review)

## Proposed architecture (owner's direction)

1. Registry serves as the introduction and discovery service for mobile Clients and Relay Servers.
2. A Client with no usable Relay contact requests one from Registry. Registry selects a suitable Relay, returns its contact information to the Client, and notifies that Relay of the Client's connection request.
3. Once the introduced Client and Relay establish direct communication, Registry's role in that connection is complete.
4. Relay issues the Client a Relay-local token with a one-month TTL. Subsequent Client–Relay requests are direct and do not require Registry mediation or per-request Registry authorization.
5. If the Client can no longer connect because the Relay's IP/domain or token has changed, the Client requests Registry to introduce another suitable Relay.
6. Relay periodically contacts Registry to report availability and current IP/domain so Registry can maintain an up-to-date address book.

## Objectives

- Reduce ongoing Client–Relay dependence on Registry after introduction.
- Allow an independent Relay operator to manage local Client sessions and local credentials.
- Preserve Registry's discovery role and avoid giving independent operators Registry-wide signing or authentication secrets.

## Open design questions (not approved decisions)

- Secure introduction: Client identity, authenticated notification or verifiable introduction artifact, expiration, replay protection, and delivery/race handling.
- Relay enrollment, identity binding, heartbeat authentication, endpoint verification, per-Relay credential rotation and revocation (F-01, F-04, F-05).
- Registry signing authority and impact of retiring or migrating Registry-managed grants (F-02, F-03).
- Relay-local token generation, scope, storage, expiry, renewal, revocation, rotation, abuse controls and the exact definition of one month.
- Client failover: distinguish transient network failure from invalid credentials or obsolete endpoint; determine whether a refreshed contact for the same Relay may be used before selecting another.
- Relay availability, heartbeat cadence, stale address handling and Registry outage behavior.
- Relay-to-Relay Federation: peer discovery, admission, authentication, authorization, push/pull and revocation; do not infer a redesign from the Client–Relay proposal alone.
- Migration and compatibility with existing Registry, Relay and mobile Client protocol implementations; preservation of existing data and credentials.

## Current task boundary

Defer this protocol redesign. Prioritize a standalone Relay package, Docker-only provisioning and administration, runtime identity/permissions, configuration and data persistence, start/stop/restart, health/logs, password reset/recovery, backup/restore, and operator installation/operation documentation.

Independent installation is distinct from secure admission to the existing managed Federation. Do not distribute Registry-wide shared/signing secrets to third-party operators or claim secure independent Federation participation until the related blockers are resolved. Validate installation and local operations separately; assess which local or legacy-mode features are actually supported by current code before documenting them. Keep existing official infrastructure and production credentials unchanged unless separately approved.

No implementation, protocol migration, production change, or Codex delegation is authorized by this backlog entry.
