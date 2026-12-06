# PeerMesh — Managed Relay & Federation Enrollment

## Architecture Design Document

| Field | Value |
|---|---|
| Project | PeerMesh (Disaster App) |
| Task | Task 2 — Managed Relay & Federation Networks |
| Design workstream | MR-02A — Registry Operator Portal, Relay Verification and Enrollment (proposed name) |
| Version | 0.5 — E1-D implementation reconciliation; Development acceptance complete |
| Date | 2026-12-06 |
| Status | E0/v0.3 agreed; E1-A–E1-D accepted in Development; E1-D.4 final Git checkpoint pending; no public release |
| Suggested path | `docs/designs/MANAGED_RELAY_ENROLLMENT_ARCHITECTURE.md` |
| Source baseline | User-supplied `server(1).zip`, SHA-256 `5ee21c9b50e3d8a189fb8caa71b444ded71b3416f6d35defa0cf4c8c86fa434b` |
| Related backlog | `docs/backlogs/registry-introduction-and-relay-session-redesign.md` (2026-12-03) |

> This is a working design document. It does not replace the existing Registry, Relay or Federation protocol specifications. EN-01–EN-15 record agreed architecture directions. Sections 6, 8, 9, 11 and 15 distinguish accepted account/portal behavior from future enrollment design. Unimplemented routes, fields and numerical defaults remain proposed. The [Operator Account Contract](../contracts/OPERATOR_ACCOUNT_CONTRACT.md) and [Web Design Contract](../contracts/PEERMESH_WEB_DESIGN_CONTRACT.md) record the implemented boundary. No source or production configuration changes are authorized by this document alone.

## 1. Executive summary

PeerMesh separates installation from participation in a managed Federation Network. A freshly installed Relay is not a member. A Relay operator must be able to register through a public Registry Operator Portal, prove control of a reachable Relay, obtain a Relay-specific JSON Onboarding Bundle, and import that bundle through the Relay Admin console. Registry administrators administer membership and abuse policy but must not generate or download onboarding secrets for operators.

The fundamental change is from shared-secret, heartbeat-driven registration to explicit, identity-bound enrollment. Registry verifies both local operator authorization and possession of a Relay identity key at the advertised public endpoint before issuing a bundle. Only successful activation creates an active membership. Heartbeat updates availability of an existing membership and detects candidate public IP changes; it cannot create a member, replace its identity key, or approve a new endpoint. Dynamic Relay Endpoint Management (DREM) verifies changes before publishing them, preserving identity and membership. Public HTTP and IP-based HTTPS are supported alongside recommended domain-based HTTPS; transport eligibility and trust are independent of membership.

This workstream establishes the control-plane foundation for the later Client Introduction, Relay-local Client Sessions and Relay-to-Relay Federation workstreams. It does not attempt to finish those protocols here.

## 2. Owner direction, scope and non-goals

### 2.1 Owner direction already established in discussion

- Task 1 (installation, deployment and basic operations) is complete. Preserve that foundation and its documented limitations.
- Task 2 implements Managed Relay and Federation Networks. Task 3 addresses Independent Relay networking later.
- Provide a publicly accessible Registry portal through which any prospective Relay operator can initiate registration and obtain their own JSON Onboarding Bundle after verification.
- Remove bundle issuance/download from Registry Admin; do not expose the existing shared-secret export endpoint to operators.
- Registry must verify the actual target Relay before granting onboarding; prevent registration spam and unauthorized registration of another operator's Relay.
- Provide a place in Relay Admin to import the bundle.
- Registry serves as introduction/discovery service in the target Client architecture. Relay issues its own approximately one-month client session token after introduction, and direct Client–Relay communication follows.
- Do not distribute Registry-wide signing/authentication secrets to third-party Relay operators.
- Update existing network documentation after the corresponding implementation and acceptance; use this separate working design meanwhile.

### 2.2 Additional agreed architecture constraints (v0.3)

- EN-05/06: Relay-generated Ed25519 identity; operator accounts use username/password and single-use recovery codes, with no mandatory email or external mail service.
- EN-07/08: Configurable admission (`open` default, `approval_required`, `closed`); one managed Federation only per Relay installation. No multi-federation runtime or expansion abstraction in scope.
- EN-09/10: Registry-signed JSON and one-time identity-bound activation token; protected filesystem keys, PostgreSQL Relay dynamic state, SQLite Registry state.
- EN-11/12: Native multi-layer anti-abuse controls without CAPTCHA integration; three production endpoint profiles (public IP + HTTP, public IP + HTTPS, domain + HTTPS), ordered endpoint trust ceilings, explicit isolated development allowlist. Registry control-plane HTTPS remains mandatory in production.
- EN-13/14: Direct Ed25519 signed heartbeat, update-only for availability and endpoint observations; automatic public IP reverification, controlled manual profile/port/key changes and membership lifecycle including backup recovery. Lost/compromised keys require revocation and new enrollment, not portal-only key replacement.

### 2.3 In scope for this design

Operator account boundary; public portal; Relay identity; challenge issuance; local authorization; endpoint verification; abuse controls; JSON bundle issuance/import; activation; membership persistence; heartbeat and directory eligibility; Registry/Relay Admin UX; recovery, revocation and migration; acceptance gates. Interfaces for subsequent workstreams are defined only at architectural level.

### 2.4 Non-goals

No new mobile build, full client admission protocol, final relay-to-relay peer protocol, federation group authorization redesign, content encryption changes, message replication redesign, Independent Relay networking, multi-Registry federation or multi-federation abstractions, scheduled automatic key rotation, advanced ownership recovery, CAPTCHA or external anti-bot integrations, email verification or mail recovery infrastructure, trust based solely on hosting provider, mandatory domain or static IP, built-in certificate authority/ACME automation, native NAT traversal or tunnel gateways, public APK distribution, or changes to production credentials at this stage. Existing backup/restore procedures remain in effect; identity recovery introduces additional requirements rather than redefining Task 1 as complete disaster recovery.

## 3. Baseline audit and gap analysis

The archive was inspected as source, not executed. Only selected source/configuration-example files were extracted for analysis; live `.env`, runtime databases and credential files were not needed or reproduced. The archive does not establish a Git commit or deployed VPS equivalence. Android and full project-level protocol documents are outside this server archive.

| ID | Evidence in supplied baseline (paths relative to `server/`) | Finding / required change |
|---|---|---|
| B-01 | `registry/src/index.js`, `handleRequest` (around 1652); `registry/src/public/admin-registry/` | `/` redirects to `/admin`; no separate operator web application in the inspected public tree. Add public landing and operator routes. |
| B-02 | `registry/src/index.js`, `buildRelayOnboardingBundle` (641), `/admin/api/onboarding/relay-bundle` (1153); `registry/src/public/admin-registry/index.html` (114–148), `assets/registry_admin.js` | Admin session + CSRF + reason gates protect existing export; export contains global HMAC secrets in a `.env` snippet. Remove panel, API, generator and frontend handlers at cutover. Keep audit principles. |
| B-03 | `registry/src/auth.js`, `verifyRegistrySignature`; `relay/src/registry_request_signing.js` | Shared HMAC does not bind a request to an enrolled Relay key. Modern signature branch accepts timestamp-valid signatures without consuming nonce; legacy branch has nonce tracking. Replace managed control-plane auth, including replay protection. |
| B-04 | `relay/src/registry_heartbeat_client.js`, `sendHeartbeat`, `enabled`, `start` | Heartbeat requires config flag, Registry URL and global secret; `public_key: relayId` is a placeholder, not a cryptographic identity. Start/stop are static lifecycle hooks; adapt to persistent dynamic membership. |
| B-05 | `registry/src/index.js`, `/v1/registry/relays:heartbeat` (1683); `registry/src/db.js`, `upsertRelayStmt` (266), `upsertRelay` (1126) | Heartbeat upserts arbitrary Relay IDs and overwrites public key/endpoint. Replace with authenticated lookup and constrained update. |
| B-06 | `registry/src/db.js`, `openDatabase` | SQLite (WAL, foreign keys) with `relays`, `used_nonces`, audit, certificates, federation sessions, policy and client grants. No operator/account ownership/enrollment tables in inspected schema. Add versioned migrations. |
| B-07 | `relay/src/client_relay_sessions.js`, `issueSession` | Session `Map` and grant-bounded expiration; cannot satisfy durable independent one-month sessions simply by changing TTL. Subsequent workstream. |
| B-08 | `relay/src/app.js`, `createApp`; `relay/src/routes.js`; `relay/src/routes_admin.js` | Existing app creates heartbeat/session/federation services from static config. Admin routing includes peers, settings, public token and metrics, but no membership import. Add membership service and protected admin routes; do not weaken other request authentication. |
| B-09 | `relay/docker-compose.yml`; `relay/tools/sync-release.sh`; `relay/tools/backup-production.sh` | Non-root Relay UID/GID 20002, writable persistent `secrets/relay` and `data`, PostgreSQL volume and backup utilities. Reuse storage boundary; do not write `.env` from UI or grant Docker socket/root access. |
| B-10 | `relay/src/config.js`, `.env.example`; `relay/src/registry_session_client.js`, `federation.js`, `federation_push.js` | Old Registry integration flags and session mechanisms coexist with local federation code. New membership must not silently enable legacy grants or global-secret federation. Explicit protocol transition required. |
| B-11 | `relay/src/routes_admin.js`, `requireSession`; `relay/src/admin_auth.js` | Local admin session and file-backed admin credentials exist. New mutation routes need explicit CSRF/origin protection and recent reauthentication; do not assume Registry Admin CSRF implementation automatically covers Relay Admin. |

The baseline already uses three trust values: `community`, `verified`, `trusted` (`registry/src/client_access_grants.js` and `federation_sessions.js`, `TRUST_RANK`; `index.js` policy/admin validation; `db.js` policy defaults and metrics; `src/public/admin-registry/assets/registry_admin.js` trust controls). Proposed compatibility mapping retains these wire/storage values, with Secure as a display label for `verified`. Do not add a fourth rank or silently reinterpret legacy grants, membership or trust history. Audit all readers/writers, including Android, abuse-driven demotion, metrics and policy defaults before cutover.

Existing Registry and Relay package scripts include `test:admin-onboarding-bundle`, `test:signed-heartbeat-compat`, client-grant/session, federation and production regression tests. These are useful migration evidence, not evidence that the new design is implemented or tested.

## 4. Architecture and trust boundaries

```mermaid
flowchart LR
  O[Relay operator browser] -->|Account session| P[Registry Operator Portal]
  O -->|Local admin session| A[Relay Admin]
  G[Registry administrator] --> M[Registry Admin]
  P --> E[Registration and enrollment service]
  M --> E
  E --> D[(Registry SQLite)]
  E -->|Bounded signed endpoint verification (HTTP or HTTPS)| R[Relay enrollment endpoint]
  A --> L[Relay membership service]
  L -->|Signed authorization / activation / heartbeat| E
  R --> L
  L --> K[(Local identity key)]
  L --> S[(Relay PostgreSQL)]
  P -->|JSON bundle download| O
  O -->|Import and confirm| A
```

| Actor / asset | Authority and limits |
|---|---|
| Operator account | Manage only its own registrations and memberships. Account alone does not prove Relay control. |
| Relay local administrator | Authorize local registration, import and activate a bundle. Cannot grant Registry membership by itself. |
| Registry | Validate, issue membership and signed configuration; administer federation admission. Cannot sign as a Relay or decrypt its local private identity key. |
| Relay identity | Unique signing key proving possession, not evidence of benign operator behavior or unmodified software. |
| Registry administrator | Review, suspend, revoke and inspect audit records. No operator bundle or private-key export. |
| Client and peer Relay | No access to operator/admin endpoints. Later protocols consume verified membership, not registration requests. |

Registry browser and Relay-to-Registry control-plane transport uses authenticated HTTPS in production. Public Relay endpoint verification may use HTTP or HTTPS as specified in section 9.2; HTTP carries only signed, purpose-specific non-secret challenge messages. HTTP data-plane use requires separate authenticated confidential session design and acceptance (section 12). Trust anchors are established independently of untrusted bundle contents. Registry TLS identity, Registry application signing key, Relay identity, browser account credentials, and future Client/peer session credentials are distinct. A compromised operator account alone cannot activate a new identity without local authorization; compromise of the Relay private key enables impersonation of that Relay until revoked, not of other Relays. Registry compromise remains a control-plane trust failure; cryptographic isolation does not eliminate that risk.

## 5. Enrollment protocol

### 5.1 Agreed architecture choices; technical details pending

Use locally generated Ed25519 signing keys (Node crypto supports the primitive; confirm interoperability during implementation). Maintain a stable, opaque Relay ID associated with a public-key fingerprint, not derived from endpoint or operator name. Proposed initial mapping: preserve the existing locally generated Relay ID only after uniqueness check; bind it to its key at first successful verification. Registry membership ID is separate from Relay ID. Single Federation Only: one current managed membership per installation, including suspended or leave-pending state; one operator may own multiple Relay installations (proposed ownership cardinality). No multi-federation context or abstraction is required. A new membership requires the previous membership to be closed according to the leave/revocation contract; historical records do not count as current memberships.

Use explicit administrator authorization, two distinct random challenges (registration and endpoint verification), a signed JSON bundle and a one-time activation token bound to the verified key. No permanent bearer API key is exported. Reuse existing Node/SQLite/PostgreSQL stack; no new frontend framework required.

### 5.2 Prerequisites

Relay installation is healthy and a supported public endpoint profile routes to that Relay (section 9.2); local admin credentials are available. Production Registry has a configured canonical public HTTPS origin and signing key, not a URL inferred from arbitrary request Host headers. Operator has authenticated portal account. Accounts use username + password + single-use recovery codes (EN-06); no email, phone, mail provider or external identity service required. Account creation, login and recovery are independently bounded. No KYC, real-name requirement or proof of legal identity is implied.

### 5.3 End-to-end sequence

```mermaid
sequenceDiagram
  actor O as Operator
  participant P as Registry Portal
  participant G as Registry Enrollment
  participant A as Relay Admin
  participant R as Target Relay
  O->>P: Sign in, enter name and endpoint profile / port / domain
  P->>G: Create bounded registration request
  G-->>P: Registration ID and challenge, expires_at
  O->>A: Enter Registry origin and registration challenge
  A->>R: Authorize after local admin confirmation
  R->>G: Fetch challenge context over verified HTTPS
  G-->>R: Bound registration context + Registry identity
  R->>G: Signed authorization with Relay public key
  G->>R: Fixed-path endpoint verification, fresh nonce
  R-->>G: Signed response for authorized registration
  G->>G: Verify signature, uniqueness, policy and endpoint
  G->>G: Apply admission mode and approval state
  G-->>P: Verified; bundle available only if admitted
  O->>P: Request download
  P->>G: Issue single valid activation token + signed JSON
  G-->>O: Onboarding Bundle
  O->>A: Import bundle; review and confirm
  R->>G: Activate with token and key proof
  G->>G: Atomically redeem token, activate membership
  G-->>R: Signed activation receipt
  R->>R: Persist receipt and start heartbeat
  R->>G: Signed heartbeat
  G-->>R: Membership status and heartbeat receipt
```

The sequence is normative intent, not a wire-ready protocol. In particular:

1. **Create request:** Registry enforces account/session/CSRF, quota, syntactic URL validation and duplicate pending checks. Create a temporary row; no external network probe, directory entry, active membership, or long-lived credential yet. Generate a CSPRNG challenge of at least 128 bits, store only its hash, bind it to account/request/endpoint profile (domain or IP mode, scheme and declared public port)/expiry. For dynamic IP, the concrete candidate address is bound at signed authorization; no arbitrary user-entered IP probe. Return it only to the authenticated owner. Use a copyable high-entropy value, not a short guessable PIN.
2. **Local authorization:** Operator enters Registry origin and challenge in Relay Admin. Relay resolves the explicitly selected Registry over validated HTTPS with outbound restrictions (isolated development exceptions and independently provisioned trust per section 9.2). Fetch authoritative registration context using a bounded, rate-limited challenge lookup. Display Registry identity, requested endpoint profile and declared public port/domain, requesting account handle or non-sensitive account identifier and expiry before explicit confirmation. Do not send Relay Admin password, session cookie or private key to Registry. Require recent local reauthentication and CSRF/origin checks. Generate identity once if absent; never overwrite existing private key. Store pending authorization locally before sending proof.
3. **Signed authorization:** Relay signs a purpose-specific message binding registry ID, federation ID, registration ID, operator ID, normalized endpoint profile and declared public port/domain, local Relay ID, key fingerprint, challenge, issued-at and expiry. Registry validates registration state and signature using submitted key, atomically binds the key and candidate endpoint to the request, and consumes challenge for authorization. In dynamic IP mode derive candidate IP from the authenticated request connection/trusted ingress, not an unchecked IP field or forwarded header. A separate static address or multi-homed override is not part of automatic discovery and needs explicit verified policy. Duplicate submissions are idempotent only for identical proof and context. A proof is not enough by itself to grant membership.
4. **Endpoint verification:** Registry starts a bounded job only after authorization is accepted. It sends a separate random nonce to the normalized public candidate destination (IP literal or DNS-resolved domain) at a fixed protocol path. Relay responds only if it has a matching unexpired local authorization and can authenticate the requesting Registry; verify challenge signature with the Registry key pinned during local authorization. It signs the endpoint verification transcript with its local key. Registry compares nonce, context, public key, endpoint and protocol version and checks policy/uniqueness. Consume verification nonce on success; never sign arbitrary caller-controlled bytes. Reject mismatched context and expire stale jobs. Retry with a fresh probe nonce within the same registration TTL, not with a fresh registration automatically.
5. **Issue bundle:** Only the authenticated registration owner can issue/download after verification and admission. Manual approval never bypasses verification; recheck current admission and verification freshness at issuance and activation. A successful verification is not yet active membership. Reissue invalidates earlier unredeemed activation tokens atomically; rate limit and audit issuance. A fresh verification is required if endpoint, key, owner or verification TTL changes. Do not allow an admin to download on behalf of operator.
6. **Import:** Parse JSON with strict size and schema limits. Verify signature against independently pinned Registry key; confirm local key/Relay ID, registration, intended endpoint, federation, expiration and activation context. A preview must not mutate active membership, consume token or make arbitrary network calls. Explicit confirmation begins activation; reject a different active membership unless an approved leave/re-enrollment workflow was completed.
7. **Activate:** Relay stores a durable activation intent before request. Registry validates a fresh signed activation proof and token hash, current registration state, endpoint binding, verification freshness and uniqueness. If verification became stale, require a new verified request (no silent endpoint substitution). Transactionally redeem token, set membership active and store an activation receipt. Respond with signed receipt and policy version. Relay verifies receipt, persists it and only then starts managed heartbeat. The first successful heartbeat marks the Relay online; eligibility additionally requires current verified endpoint, trust/capability policy and approved transport/session security. Membership alone does not establish availability or permission to carry sensitive traffic.
8. **Recover:** If activation committed at Registry but response was lost, Relay can retrieve the same receipt using authenticated key proof and activation idempotency ID. A different key, token or registration cannot reuse that receipt. Recovery does not reactivate a suspended/revoked membership. No raw token needs to be retained once receipt is saved. Crash recovery reconciles pending local state with Registry; never issue a second active member for the same Relay.

### 5.4 Endpoint and identity verification guarantees

The protocol establishes control of the Relay private key and operational control of an endpoint responding with that key at verification time. Local admin authorization is enforced by the genuine Relay implementation; a malicious compatible server can generate its own valid key/proof. This is not remote attestation of source code, physical hosting, operator intent, identity in the civil-law sense, or safety of message content. Multiple real Relays can still be operated by one adversary (Sybil risk); admission, quotas, reputation, isolation and later federation authorization remain necessary.

## 6. API surface — implemented account/portal and proposed enrollment

E1-B/E1-C implemented the following routes behind the default-off feature gate. Exact wire contract: [Registry Operator Authentication API](../../server/registry/docs/registry_operator_auth_api.md). E1-D.2a added Docker-accepted Operator registration routes to this same boundary; E1-D.2b added Docker-accepted Admin admission routes, as recorded in the [Relay Registration Contract](../contracts/RELAY_REGISTRATION_CONTRACT.md). Remaining enrollment and membership routes are proposed. Freeze their exact methods, canonicalization, error envelopes and schemas before coding. Use a versioned managed namespace; no fallback to legacy HMAC for these paths. The v2 paths below are provisional, not a decision to reuse or replace a particular existing URL.

| Method and path | Caller / auth | Function |
|---|---|---|
| `GET /` | Public browser | Implemented landing when enabled; legacy `/admin` redirect when disabled |
| `GET /operator/login`, `/operator/register`, `/operator/recover` | Anonymous browser | Implemented account entry pages; active session redirects to portal |
| `GET /operator`, `/operator/relays`, `/operator/account` | Owner session | Implemented protected pages; E1-D.3a accepted UI connects My Relays to owned temporary registrations |
| `GET /operator/api/auth/session` | Operator session | Implemented redacted identity, CSRF and expiry |
| `POST /operator/api/auth/register`, `/login`, `/logout` | Account-specific controls | Implemented registration and session lifecycle |
| `POST /operator/api/auth/recover`, `/password`, `/recovery-codes/rotate` | Recovery proof or session + CSRF + current password as applicable | Implemented recovery/change/rotation |

E1-D.2a Operator registration API (Docker accepted):

| Method and path | Caller / auth | Function |
|---|---|---|
| `GET /operator/api/registrations` | Owner session | Owned bounded list and admission mode |
| `POST /operator/api/registrations` | Owner session + CSRF | Create challenge |
| `GET /operator/api/registrations/:id` | Owner session | Sanitized status |
| `POST /operator/api/registrations/:id/cancel` | Owner + CSRF | Cancel pending registration |

E1-D.2b Admin admission API (Docker accepted):

| Method and path | Caller / auth | Function |
|---|---|---|
| `GET /admin/api/admission-policy` | Registry Admin session, trusted ingress | Read mode/revision |
| `POST /admin/api/admission-policy` | Registry Admin + CSRF, exact origin, fixed reason code | Atomic revision-guarded policy update |

Remaining proposed enrollment API (not implemented):

| Method and path | Caller / auth | Function |
|---|---|---|
| `GET /operator/relays/:id` | Owner session | Owned Relay detail |
| `POST /operator/api/registrations/:id/bundle` | Owner + CSRF + recent auth | Issue/download JSON; no-store |
| `POST /v2/registry/enrollment/context` | Secret registration challenge | Read bounded challenge context |
| `POST /v2/registry/enrollment/authorize` | Challenge + signed key proof | Bind authorized key / queue verification |
| `POST /v2/relay/enrollment/verify` | Registry signature + matching local authorization | Fixed-path endpoint challenge |
| `POST /v2/registry/enrollment/activate` | Token + signed Relay proof | Redeem and return membership receipt |
| `POST /v2/registry/enrollment/receipt` | Signed Relay proof | Recover activation outcome |
| `POST /v2/registry/relays/heartbeat` | Enrolled Relay signature | Availability and candidate endpoint observation; never direct endpoint commit |
| `GET /admin/api/membership` (Relay) | Local admin | Redacted membership summary |
| `POST /admin/api/membership/authorize` (Relay) | Local admin + CSRF/re-auth | Explicit registration authorization |
| `POST /admin/api/membership/bundle/validate` (Relay) | Local admin | Bounded preview, no state change |
| `POST /admin/api/membership/activate` (Relay) | Local admin + CSRF/re-auth | Confirm import and activate |
| `POST /admin/api/membership/leave` (Relay) | Local admin + CSRF/re-auth | Stop participation and request deregistration |
| `POST /admin/api/memberships/:id/suspend`, `/resume`, `/revoke` (Registry) | Registry admin + CSRF/reason | Membership enforcement |
| `POST /admin/api/registrations/:id/approve`, `/deny` (Registry) | Registry admin + CSRF/reason | Manual admission after verification |
| `POST /v2/registry/memberships/leave` | Signed current Relay proof | Durable membership exit and receipt recovery |
| `POST /v2/registry/identity/rotation/*` | Owner authorization + old/new key proofs | Rotation challenge, commit, receipt recovery |
| `POST /v2/registry/memberships/endpoint/*` | Current Relay proof; owner authorization for profile/port/domain changes | Fresh endpoint verification and commit; automatic IP-only change via heartbeat-triggered bounded workflow |
| `POST /admin/api/membership/rotate`, `/endpoint` (Relay) | Local admin + CSRF/re-auth | Initiate controlled rotation or endpoint change |

Wildcard lifecycle paths above represent logical API families, not literal public routes. Registry key transition and emergency trust recovery need a separate technical contract before production.

Browser and machine endpoints have separate authentication middleware, cookie scopes and rate limits. Proposed errors: `invalid_challenge`, `registration_expired`, `endpoint_not_allowed`, `verification_failed`, `identity_conflict`, `bundle_invalid`, `bundle_expired`, `activation_conflict`, `membership_not_active`, `nonce_replay`, `rate_limited`. Use 400 for malformed input, 401/403 for authentication/authorization, 409 for state conflicts, 410 for expired/consumed resources where safe, 429 with bounded Retry-After, 503 for transient service failures. Do not disclose another owner's registration details or internal network diagnostics.

## 7. JSON Onboarding Bundle

Illustrative schema, not an actual credential:

```json
{
  "bundle_version": 1,
  "type": "peermesh.relay.onboarding",
  "registry": {
    "id": "registry-example",
    "origin": "https://registry.example.org",
    "signing_key_id": "registry-key-1"
  },
  "federation_id": "federation-example",
  "registration_id": "reg-example",
  "membership_id": "membership-example",
  "relay": {
    "id": "relay-example",
    "endpoint": "https://relay.example.org",
    "endpoint_profile": "domain_https",
    "public_port": 443,
    "identity_key_fingerprint": "<sha256-fingerprint>"
  },
  "activation": {
    "id": "activation-example",
    "token": "<one-time-random-token>",
    "issued_at": 1796400000,
    "expires_at": 1796401800
  },
  "policy": {
    "version": 1,
    "heartbeat_interval_seconds": 60
  },
  "signature": {
    "algorithm": "Ed25519",
    "key_id": "registry-key-1",
    "value": "<base64url-signature>"
  }
}
```

Bundle binds the verified endpoint snapshot and profile at issuance/activation, not a lifetime IP restriction. Before activation an address/profile change requires fresh verification and reissue; after activation use DREM without re-enrollment. Bundle uses a pinned Registry signing key; a public key supplied within the file cannot establish trust by itself. Production Registry key discovery occurs over independently authenticated HTTPS during local authorization; show the Registry origin/fingerprint for confirmation. The controlled trust-anchor lifecycle is within EN-14; its exact protocol remains to be specified. Proposed transition uses old-key-signed new-key metadata and authenticated HTTPS, with explicit operator recovery if the anchor is lost. Reject unknown algorithms/versions and ambiguous JSON fields; signature covers every field except the signature object. Proposed canonical JSON uses RFC 8785 (JCS) after strict parsing; adopt a tested implementation and freeze test vectors, including UTF-8 and duplicate-key rejection, before rollout.

Activation token: at least 256 random bits, generated by CSPRNG, stored as digest only at Registry, expiring and single-use for activation. A downloaded file is sensitive even though key possession is also required. Use `Cache-Control: no-store`, attachment filename, no query-string credentials or browser persistent storage, no third-party analytics, no content logging. Delete local download after activation. Re-download means issue a fresh token and invalidate previous unredeemed tokens; no server-side plaintext archive. Never include Relay private key, Registry private key, operator password, database credentials, admin credential hash, `REGISTRY_SHARED_SECRET`, `REGISTRY_CLIENT_ACCESS_GRANT_SIGNING_SECRET`, or `REGISTRY_FEDERATION_SESSION_SIGNING_SECRET`.

## 8. State machines and persistence

```mermaid
stateDiagram-v2
  [*] --> PendingAuthorization
  PendingAuthorization --> PendingVerification: local signed proof accepted
  PendingVerification --> Verified: endpoint proof accepted
  PendingVerification --> Failed: verification exhausted
  Verified --> AwaitingApproval: manual admission
  AwaitingApproval --> Admitted: Registry Admin approves
  AwaitingApproval --> Failed: denied
  AwaitingApproval --> Expired
  AwaitingApproval --> Cancelled
  Verified --> Admitted: open admission
  Admitted --> BundleIssued: owner issues bundle
  Admitted --> Expired
  Admitted --> Cancelled
  BundleIssued --> BundleIssued: bounded reissue
  BundleIssued --> Activated: token redeemed
  PendingAuthorization --> Expired
  PendingVerification --> Expired
  Verified --> Expired
  BundleIssued --> Expired
  PendingAuthorization --> Cancelled
  PendingVerification --> Cancelled
  Verified --> Cancelled
  BundleIssued --> Cancelled
```

Registration (temporary) is distinct from membership (durable), connectivity (derived) and endpoint verification state (`pending`, `verified`, `unreachable`, `expired` or equivalent). A heartbeat can be accepted while endpoint eligibility is blocked; IP churn, certificate failure or unreachable endpoint does not itself revoke membership. Membership lifecycle: `awaiting_activation → active ↔ suspended → revoked`; `active → revoked`, `active/suspended → left`; revoked/left are terminal; new membership requires new authorized enrollment. Expired/cancelled unactivated attempts release reservations. A suspended or leave-pending membership occupies the single current slot; local shutdown alone does not establish remote closure. Offline leave is recorded durably and reconciled, with no automatic switch to another Federation. Exact remote closure/recovery rules remain a technical decision. `active` may be offline. Connectivity: `never_seen`, `online`, `stale`, `offline`; thresholds are policy, not authority. Keep terminal audit history and prevent revoked key reuse until explicit recovery review. Define ownership uniqueness/transfer policy before implementation; no silent reassignment by matching URL or display name.

### 8.1 Registry SQLite entities — implemented account boundary and proposed enrollment

| Entity | Essential fields and invariants |
|---|---|
| `operator_accounts` (implemented) | UUID, normalized unique username, password hash, active/suspended, auth version, recovery generation, timestamps |
| `operator_sessions` (implemented) | Digest PK, owner FK, auth version, created/expiry/revoked timestamps; no stored CSRF token |
| `operator_recovery_codes` (implemented) | Integer code ID, owner FK, code digest, generation, created/consumed/revoked timestamps; single-use atomic redemption |
| `operator_rate_limits` (implemented) | Scoped bucket digest PK, expiry, attempts; durable fixed-window admission budgets |

Physical schema and transitions are recorded in the [Operator Account Contract](../contracts/OPERATOR_ACCOUNT_CONTRACT.md). The following logical entities are proposed except the E1-D.1 persistence implementation described below:

| Entity | Essential fields and invariants |
|---|---|
| `relay_identities` | Stable Relay ID, public key, unique fingerprint, owner ID, key version, status; no private key |
| `relay_registrations` (E1-D.1; Docker accepted) | Owner FK, profile/hostname/port, request ID, digest, pending/cancelled/expired state, timestamps and admission revision. Later key binding/verification fields and states remain proposed. |
| `relay_admission_policy` (E1-D.1; Docker accepted) | Singleton open/approval_required/closed, revision, timestamp and Admin actor. Admin policy HTTP Docker accepted in E1-D.2b; actual approval deferred. |
| `relay_verification_jobs` | Registration or membership FK, candidate endpoint generation, nonce digest, lease/attempt/expiry, result; bounded queue, no raw response body |
| `relay_memberships` | ID, identity FK, registry/federation ID, approved endpoint/profile/port, last observed IP, candidate and verified endpoint generations, verification status/time, trust ceiling and administratively assigned trust, state, policy version, activation/last-seen times; one current membership per identity (including suspended/leave-pending), unique verified endpoint among current memberships (proposed initial constraint) |
| `relay_activation_tokens` | Activation ID, registration/membership FK, token digest, issue/expiry/redeemed/revoked times; one valid token per registration |
| `relay_activation_receipts` | Activation ID, membership ID, key fingerprint, immutable signed receipt or deterministic equivalent |
| `managed_lifecycle_operations` | Durable rotation/endpoint/leave operation IDs, state, key versions, signed receipts, audit references; idempotent reconciliation |
| `managed_request_nonces` | Key ID / purpose / nonce unique, expiry; atomically consumed, persistent replay protection |
| `registry_audit` | Extend existing audit with actor type/id, action, registration/membership ID, sanitized outcome, correlation ID |

See [Relay Registration Contract](../contracts/RELAY_REGISTRATION_CONTRACT.md) for the E1-D.1 persistence boundary, validation, quotas and E1-D.2a Docker-accepted Operator HTTP and E1-D.2b Docker-accepted Admin policy HTTP integration and E1-D.3a accepted Operator registration UI. No approval, verification, membership or directory behavior is added at this checkpoint.

Reuse existing `relays` as a directory projection or migrate its role after reviewing foreign keys and all reads. Do not maintain two independent sources of truth. Directory eligibility must join current membership and current verified endpoint, effective trust and per-operation transport capability, never merely `last_seen`. Add schema migration tests on copies of the current SQLite database shape; preserve beta/feedback/moderation, policy, audit and historical rows. No destructive migration or automatic legacy membership promotion.

### 8.2 Relay local storage

Proposed `secrets/relay/identity/` under existing protected mount (`/app/admin-secrets`), runtime UID/GID 20002, directory 0700 and private-key file 0600. Generate via atomic exclusive write; reject symlink/hardlink substitutions and unsafe permissions; never regenerate on missing/corrupt key when enrollment state exists. Registry anchor/public key and dynamic membership state are stored in PostgreSQL; pin integrity and fail closed on mismatch. Registry signing private keys use protected filesystem storage, outside SQLite dumps. Store pending rotation keys durably before committing remote rotation; preserve the identity/key version binding on backup and restore. Membership state, authorized registration context, receipt and replay ledger in PostgreSQL via new forward migrations after 017; use transactional writes. Activation intent persists before network call; raw token retention minimized, protected if needed for crash retry, delete after success/cancel/expiry. Existing `.env`, Admin credential, event tables, cursors and persistent volume remain unchanged.

`app.js` should start managed services only after loading and validating persistent membership. A fresh install is `not_enrolled`, healthy/ready as a local service, with managed network actions disabled. Dynamic enrollment starts/stops heartbeat and later managed connection workers without Docker privileges or `.env` writes. Ensure a single worker per membership, no overlapping sends, timeout/backoff/jitter and orderly shutdown.

## 9. Security and anti-abuse design

### 9.1 Registration resource limits (proposed starting values)

The table below concerns future Relay enrollment, not implemented account authentication quotas. E1-B implements durable per-IP/global/username/account fixed-window budgets and bounded KDF; see the exact API contract for current values.

| Control | Initial proposal |
|---|---|
| Registration authorization/verification window | 10 min |
| Pending registrations per operator | 3 |
| New attempts per operator | 10/hour |
| Endpoint verification attempts per registration | 3 |
| Verification freshness at activation | 10 min from successful probe |
| Bundle token maximum lifetime | 30 min, additionally capped by verification freshness; require reverify if stale |
| Pending record retention | 24 h after terminal/expiry, subject to audit policy |
| Request body / bundle | 16 KiB / 32 KiB |
| Outbound verification | 5 s total timeout, 16 KiB maximum decoded response, no redirects |
| Verification job concurrency | 8 globally, 1 per normalized endpoint; tune after load testing |
| Heartbeat cadence | 60 s, jitter; stale after 3 missed intervals, offline after 10 (proposed) |
| Signed message clock skew | ±60 s (proposed; account for clock synchronization) |

Apply additional limits per source IP/prefix, account, key, endpoint, destination IP and globally; account creation, password attempts, context lookup and activation have independent quotas. Use trusted reverse proxy configuration, not arbitrary forwarded headers. Bound total pending rows, job leases, queue size, DNS lookups, CPU and DB work; return 429/503 before expensive work when overloaded. Cleanup expired requests/tokens/nonces/jobs in bounded batches; avoid unbounded audit growth. Introduce fair quotas for shared NATs and an explicit review/recovery path. Open self-service is the agreed default, not unlimited enrollment or automatic trust. Native protection is mandatory; CAPTCHA integrations and external anti-bot services are out of scope. Preserve durable quota state where reset would permit abuse, reserve bounded capacity for enrolled Relay traffic, and test that registration floods do not starve heartbeat processing. Numeric thresholds require technical review and operational tests.

### 9.2 SSRF and verification safety (release blocker)

Production policy distinguishes the Registry control plane from Relay public endpoints. Registry portal, key discovery, authorization, activation, heartbeat and lifecycle requests to Registry require validated HTTPS. Relay Admin credentials, session cookies, recovery codes, activation tokens and private keys must never traverse public HTTP. Registry → Relay verification supports the three public profiles below; do not use HTTP for bearer tokens or sensitive traffic. Development is a separate explicit isolated allowlist, not an HTTP production bypass.

| Profile | Endpoint example (documentation only) | Endpoint trust ceiling (proposed compatible value) | Address tracking |
|---|---|---|---|
| `public_ip_http` | `http://203.0.113.10:18080` | Community (`community`) | Observed public IP + declared port |
| `public_ip_https` | `https://203.0.113.10:18080` | Secure (`verified`) | Observed public IP + declared port; valid IP certificate |
| `domain_https` (recommended) | `https://relay.example.org` | Trusted (`trusted`) | Stable hostname; DNS may change |

Static and dynamic public IPs are supported; no VPS, paid domain, fixed IP or external DDNS/tunnel provider is mandatory. The operator configures a reachable inbound port, forwarding/firewall as necessary, and TLS termination (Relay, reverse proxy or compatible gateway) for HTTPS. CGNAT without reachable ingress cannot pass verification; native tunneling/NAT traversal is outside scope. Domain + HTTP is not a separate profile in this revision. All profiles require equivalent Ed25519 ownership and membership checks.

Trust order is Community < Secure < Trusted. This is an endpoint assurance/operational policy, not a claim that domain TLS uses stronger encryption than IP TLS or that an HTTPS operator is benign. Proposed reuse of existing `verified` storage/wire value for the Secure label avoids an enum migration; confirm in technical design. Registry computes the ceiling from independently verified endpoint evidence, never self-reported transport or trust. Effective trust is no higher than the ceiling and the Registry-authorized trust assignment, with abuse demotion/suspension/revocation taking precedence. Do not automatically undo administrative demotion after reverification or TLS upgrade. No legacy trust elevation by schema migration. Initial assignment and promotion rules, mapping of old policy floors, and per-operation eligibility require explicit review; unknown trust values fail closed. Enrollment is available to all profiles, but admission and effective data-plane permission remain distinct. A minimum policy must not accidentally exclude all lower-tier community participation without an explicit policy decision.

**Common destination controls:** Normalize origin; no credentials/query/fragment/path override, redirects, arbitrary headers or URL-provided proxy. Validate numeric ports and constrain operator-declared public ports to an explicitly reviewed allow/deny policy; reject service/control-plane destinations and prohibited ports. Apply public-routable checks to literal IPv4/IPv6 and all A/AAAA answers including mapped addresses; reject loopback, private, link-local, multicast, unspecified, reserved/special-use and cloud metadata destinations. Fail closed on mixed permitted/forbidden DNS answers. Pin validated IP for actual connection and check connected address; preserve original hostname for TLS SNI/name validation. Repeat per connection; no resolver/proxy bypass. HTTPS validates chain, expiry and hostname or IP subject alternative name as appropriate; never skip certificate validation or silently fall back to HTTP. Fixed protocol method/path, bounded body/response, no redirects, egress firewall/isolated verifier and destination/identity/global quotas remain mandatory for both transports. Protect local/control-plane services even if reachable via public IP; restrict ingress verification route separately from Admin. No probe before signed authorization; attacker-generated keys can still authorize arbitrary requests, so restrict dynamic candidates to observed ingress IP and approved port, and enforce bounded verification, not arbitrary scanning. Public address observation relies on a correctly configured trusted ingress boundary; untrusted forwarding headers are ignored.

For HTTP verification, Registry signs a fresh purpose-specific challenge and Relay checks its pinned Registry key before responding. Bind both signatures to identity, membership or registration, normalized candidate endpoint, nonce and expiry; no bearer credentials or reusable session secrets in these requests. This proves possession at a reachable endpoint, not confidentiality or absence of an active forwarding attacker. It does not authorize plaintext Client or peer sessions.

For IP HTTPS, a valid publicly trusted certificate must match the actual IP. On IP change the operator's TLS tooling must provision a certificate for the new address before verification succeeds; certificate expiry/mismatch blocks HTTPS eligibility without revoking membership. ACME provider requirements and validation ports may differ from the declared service port; automated certificate issuance/renewal is an operator responsibility, not a new PeerMesh service. No automatic downgrade. Domain HTTPS re-resolves DNS and verifies endpoint identity/reachability and TLS freshness; same hostname changing public addresses is not a change of Relay ID or membership.

Development exception (EN-12): explicit local-only allowlist for isolated one Registry/two Relay topology, with HTTP allowed for local Registry and Relay test endpoints. Never bypass signature, replay, authorization or endpoint identity checks. Bootstrap development trust from a preconfigured test key/fingerprint or independently authenticated channel, not unauthenticated HTTP key discovery. Production startup/deploy rejects development profile or allowlist settings. Test real DNS rebinding, mixed public/private answers, IPv6 encodings, redirects, disallowed ports, oversized/compressed responses, timeouts and egress controls. Official Registry and Relay on the same VPS should use public HTTPS origins; do not relax address rules to make it pass.

### 9.3 Signing and replay protection

Freeze separate purpose/domain tags for authorization, verification request/response, bundle, activation/receipt and heartbeat. Proposed canonical message contains protocol version, purpose, signer/key ID, audience (Registry or Relay), federation ID, HTTP method/path (and canonical query when allowed), request ID, timestamp, nonce, body SHA-256, plus context-specific binding fields in body. Use deterministic encoding, strict field validation and cross-language test vectors. Verify key and membership before privileged side effects; persist atomic nonce consumption across restarts, with TTL covering accepted clock skew. Idempotency keys are not replay nonces; retries use a fresh signed nonce and same operation ID. Do not accept algorithm downgrade, HMAC fallback, arbitrary key changes, or valid signatures for a different endpoint/audience/purpose. A signature does not replace TLS, authorization or request limits.

### 9.4 Browser/security controls

Separate operator and admin cookies, session namespaces and authorization; Secure, HttpOnly, SameSite, narrowly scoped where feasible. Rotate session IDs on login; CSRF protection + origin validation on every mutation, including bundle issuance, local authorization and activation. Recent reauth for sensitive actions. Passwords use an approved salted password KDF, bounded parameters/concurrency, generic errors and account recovery verification; no shared Admin credentials. E1-A–E1-C implement normalized ASCII usernames, new passwords 8–128 Unicode code points (maximum 512 UTF-8 bytes), asynchronous bounded scrypt, and 10 high-entropy recovery codes are shown once, stored as digests only, consumed atomically, and regenerated only after recent reauthentication; regeneration revokes all old codes. Password reset revokes existing portal sessions, not Relay identities/memberships. No email recovery, no administrator reassignment based only on an account claim; account suspension and membership enforcement remain distinct. Enforce ownership on every resource access, not only list views. Prevent XSS via safe text rendering, CSP, no untrusted HTML, avoid third-party scripts. Audit only safe identifiers/results, not tokens, passwords, raw proofs or bundle content. Registry control-plane TLS required in production; isolated loopback preview is development-only. Implemented cookie is HttpOnly, SameSite=Strict, Path=/operator, Secure in proxy mode. Mutations require exact Origin and X-Operator-Request; authenticated mutations also require CSRF. Immediate current-password reauthentication is used for password/code rotation; future bundle reauth remains proposed. Public registration must not expose admin functions or private account metadata. Actual proxy and capacity, durable lifecycle audit, and supported account suspension operations remain release gates.

## 10. Heartbeat, membership and revocation

### 10.1 Direct signed heartbeat (EN-13)

Heartbeat uses the enrolled Ed25519 identity directly; no separate bearer token or mTLS credential lifecycle is required for heartbeat. Authenticate a known identity and current membership, check Registry/Federation audience and key version, validate timestamp and nonce, and update only allowed availability/capability fields in a transaction with nonce consumption. Unknown ID, mismatched key, replay, revoked/left membership: reject without inserting rows. Suspended members may receive an authenticated denial/status response for monitoring but must never refresh eligible availability or regain rights. Verified endpoint/key/owner/trust level cannot be overwritten via heartbeat. For IP profiles, compare trusted observed source IP on accepted signed heartbeat to verified public IP; treat signed profile/port/IP fields only as observations/hints and reject unauthorized port/profile changes. Coalesce bounded reverification for changed candidates as in section 10.5. Do not trust sender-supplied IP or browser registration IP as inbound proof. Registry receipt time, not sender timestamp, determines last seen. Directory selection requires active membership, verified current endpoint, recent accepted heartbeat, accepting-clients flag and applicable trust, transport security, introduction/capacity policy. Verification freshness is independent of heartbeat.

### 10.2 Admission and membership enforcement (EN-07/14)

`open` (default) automatically admits verified eligible registrations; `approval_required` requires additional Registry Admin approval; `closed` rejects new registration creation. No mode bypasses verification or automatically suspends existing active members. Proposed fail-safe policy: recheck admission at bundle issuance and activation; pending requests may not bypass a newly restrictive mode, and verified evidence must remain fresh. Exact pending-state transition and operator UX need technical review.

Suspension is reversible; revocation and left are terminal. Registry excludes denied members from new introductions/peer authorization immediately and returns authenticated status bound to the request. Relay persists authenticated denial and stops affected managed operations. Revocation cannot remotely erase data or make a malicious Relay stop serving; later peer/client admission must enforce Registry membership assertions and bounded freshness. Temporary Registry failure is not revocation: retain state, retry with bounded backoff/jitter, do not auto-switch to Independent mode, and preserve valid direct sessions subject to separately specified session/partition policy. No indefinite cached Federation authorization is implied.

### 10.3 Controlled Relay key rotation (EN-14)

Manual, operator-authorized rotation only; no scheduled rotation. Generate and persist pending new key before commit, obtain fresh challenge, and bind old/new proof of possession to operation ID, identity, membership, key versions and Registry audience. Require independent operator authorization (portal reauthentication plus local confirmation proposed), not merely signatures made with the old key and an attacker-generated new key. Verify membership eligibility and endpoint control where needed. Atomically commit new key and invalidate old key for authentication; retain Relay ID, membership ID and data. Return signed receipt; on lost response reconcile through an authenticated idempotent recovery operation using the persisted pending key. Never blindly roll back to old key or generate another key after uncertain commit. Subsequent client/federation specs must invalidate or refresh affected key-bound authorizations.

### 10.4 Identity and Registry trust recovery

Restore the original protected identity backup only after checking fingerprint, key version, membership and current Registry status. If private key is completely lost or compromised, block managed authentication, revoke old membership/key and perform fresh enrollment with a new identity/key after admission checks. No portal-only replacement of a lost identity, no silent ownership reassignment, no automatic regeneration on mismatch. Portal password recovery does not recover Relay private keys. Re-enrollment cannot bypass a Registry ban. Registry signing key planned rotation uses authenticated old/new-key transition and monotonic versioning; unexpected key changes fail closed. Compromised/lost Registry trust requires explicit independently authenticated recovery; an old-key signature alone cannot establish emergency trust after compromise. Exact recovery and denial policies must be specified before production.

### 10.5 Endpoint change and leave

Dynamic Relay Endpoint Management (DREM) preserves Relay ID, current Ed25519 key, owner, membership and local data across ISP IP changes. The operator authorizes the public port and profile during enrollment; changing port, scheme, domain or profile requires explicit owner/local authorization and fresh verification. Automatic IP-only changes do not require portal login, new bundle or new enrollment.

```mermaid
sequenceDiagram
  participant R as Relay
  participant G as Registry
  R->>G: Signed heartbeat over Registry HTTPS
  G->>G: Observe public IP; compare verified endpoint
  G->>G: Mark changed endpoint pending; remove from eligible directory
  G->>R: Bounded signed challenge at new candidate IP and approved port
  R-->>G: Signed response using current enrolled key
  G->>G: Validate candidate, TLS if applicable, key and generation
  G->>G: Atomically publish verified endpoint and increment version
  G-->>R: Signed outcome / next heartbeat status
```

On mismatch, record observed IP and a candidate generation, immediately withdraw the old endpoint from new introductions for the IP profile, but preserve historical verified address for audit. Registry probes only current candidate with approved port/profile and current enrolled key; signed Registry challenge includes candidate and generation. Relay accepts only authenticated challenges for its current membership and locally authorized profile/port. Coalesce duplicates, bound retries with backoff and rate/queue limits; continue heartbeat while pending. A stale asynchronous result cannot commit after a newer observation, membership/key/profile transition or revocation. Commit verified endpoint, timestamp, generation and eligibility atomically after fresh proof and current policy checks. Failed verification, CGNAT, TLS mismatch or churn leaves membership intact but endpoint ineligible; retry boundedly or expose actionable error. Never advertise a pending IP, or route credentials to an old/reassigned address. A valid unchanged heartbeat updates availability only. Add periodic bounded endpoint checks independent of heartbeat to detect loss of inbound reachability or certificate validity; exact cadence and freshness are technical defaults. For domain profiles, outbound IP changes alone do not change advertised hostname; re-resolve and reverify on DNS/reachability/TLS changes and periodic checks. Multiple public addresses, asymmetric ingress/egress and IPv6 discovery require explicit policy before supported; no arbitrary hint-driven scanning. No automatic HTTPS-to-HTTP fallback.

Proposed state fields: `endpoint_profile`, `public_port`, `last_observed_ip`, `candidate_endpoint`, `candidate_generation`, `verified_endpoint`, `endpoint_version`, `endpoint_status`, `endpoint_verified_at`, and trust ceiling/effective trust. Signed heartbeat can carry profile, declared port and optional observed-IP hint; Registry derives authoritative candidate from trusted ingress. Endpoint versions and signed/current directory responses support cache invalidation; exact schemas pending.

Leave: local reauthentication and explicit confirmation, durable leave intent, stop new managed work and heartbeat, signed leave request with idempotent receipt, Registry terminal `left` and directory exclusion, local cleanup of Federation-specific authorizations/sessions. Preserve identity, installation, local database/events, and membership audit history. If Registry unreachable, keep `leave_pending`, retry the signed operation independently of heartbeat. Proposed conservative gate: do not join another Federation before authenticated remote closure (or separately specified explicit recovery procedure). Independent Relay networking is Task 3, not an automatic fallback.

### 10.6 Lifecycle boundary

Controlled rotation, automatic IP reverification, controlled profile/port/domain changes, suspension/resume/revocation, leave and backup recovery are in scope, not optional future features. Exact wire contracts, key encoding, account/endpoint authorization, crash reconciliation and Registry key transition require technical review; offline peer/client revocation bounds belong to later workstreams and are production release gates.

## 11. User interface design

Use the accepted [PeerMesh Web Design Contract](../contracts/PEERMESH_WEB_DESIGN_CONTRACT.md): official Terms of Use visual reference, navy/cyan/slate light theme, local system font, native HTML/CSS/JS. E1-C implements landing, account creation/login/recovery, dashboard, settings and the initial My Relays placeholder behind the default-off feature gate. E1-D.3a replaces the placeholder with accepted UI for actual temporary owned registrations, profile declaration, one-time challenge, expiry, detail and cancellation. E1-D.3b adds the Admin admission page using the same visual foundation and Development-only persistent Admin credential configuration; Docker and core manual acceptance passed; all four deferred manual checks subsequently passed in E1-D.4. Verified Relay records and activation remain future work. Full Registry and Relay Admin alignment remains planned; no redesign of unrelated Admin functions.

| Surface | Required behavior |
|---|---|
| Registry landing `/` | Join instructions, public account sign-up/login, installation guide link, research/experimental notice; `/admin` remains separate |
| Operator Portal | Username/password sign-up, one-time recovery code display/download, login/recovery/settings; My Relays, registration form, challenge copy, polling of verified status, owner-only download, safe reissue/cancel, membership, connectivity and endpoint verification distinct, three profile choices, declared public port, detected/verified address, trust ceiling/effective trust and endpoint/credential management when implemented |
| Registry Admin | Remove old Bundle panel and download handler; retain network-wide status, configurable admission mode, manual review, audit, suspend/resume/revoke, review failed or suspicious registrations; no secret export |
| Relay Admin — new Federation Membership | Not enrolled: authorize registration (Registry origin, challenge, review/confirm), import JSON, validate preview, activate; active: Registry origin, Federation ID, Relay ID, public endpoint/profile, declared port, observed vs verified address, pending verification/TLS error, fingerprint, membership status, connectivity, heartbeat, manual key rotation, endpoint change, recovery status and safe leave; no secret reveal |
| Relay Dashboard | Membership summary and navigation; not enrolled is normal, not an error; preserve health/backup/metrics panels |
| Relay Settings | Static configuration remains read-only; link to Membership; no duplicate onboarding form |
| Federation Peers | Peer connections and sync health only; show enrollment state, suppress managed min-peer warning when not enrolled; keep legacy peer controls isolated pending later federation/Independent review |
| Audit Trail | Redacted registration authorization, verification, activation, failure, endpoint change, suspend/revoke/leave/rotation events |

Suggested import UX: select file → validate and display Registry/Relay/fingerprint/expiry/policy → explicit Confirm & Join → pending / active / actionable failure. File selection never changes active membership. Do not automatically visit arbitrary URL from an imported file. On failed verification, show retry/cancel without exposing internal addresses, key material or raw HTTP errors. Bundle download and activation controls remain unavailable until verified.

## 12. Integration with later Task 2 workstreams

**HTTP security release gate:** support enrollment and signed non-secret verification of public HTTP Relays, but do not enable sensitive Client/Relay or Relay/Relay operations over plaintext HTTP. Ed25519 signatures and existing event E2EE do not conceal bearer tokens, headers or all metadata. Later protocols must provide a reviewed authenticated confidential channel (standard authenticated key exchange, AEAD, replay protection and identity binding, or equivalent established secure transport); no custom unreviewed cryptography. Do not send local session tokens, introduction credentials or peer secrets in plaintext. HTTP Relays remain ineligible for operations lacking that protection even if membership and endpoint verification pass. HTTPS clients still verify expected Relay identity and TLS destination; never silently downgrade or follow unverified redirects. Document capability-based eligibility, UI and test gates separately from trust level.

- **Client Introduction:** Client asks Registry for a suitable eligible Relay. Registry securely notifies that Relay and returns contact information to Client. Design authenticated, expiring, replay-protected introduction context bound to client identity and target Relay, including delivery race and retries. Registry does not mediate every later request.
- **Relay-local sessions:** Relay issues durable, scoped, revocable local tokens with proposed 30-day interpretation of one month, subject to owner review. No Registry-wide grant signing key at Relay; local session lifetime not tied to old Registry grants. Bind sessions to Relay identity, not address. On connection failure discover a fresh authenticated endpoint for the same Relay ID via Registry, check endpoint version, current membership, identity and secure transport before reusing an otherwise valid session; no forwarding bearer credentials to old or unverified origins. Preserve per-request signatures and group authorization; distinguish transport/session permission from event/group membership. Audit Android and protocol source before freezing contracts.
- **Federation:** Relay-to-Relay admission must consume verified identities and membership assertions, not merely a public token or a client session. Peer discovery, signed authorization, revocation freshness, partition behavior, loop prevention, quotas and existing push/pull/cursor behavior need a separate design. Do not enable old global-secret federation just because new enrollment is active.
- **Independent Relay:** same identity and local session building blocks should be reusable where suitable; admission/discovery without Registry is Task 3. No assumption of automatic federation across modes.

## 13. Implementation impact map

| Area | Existing files to review/change | Proposed new modules (names illustrative) |
|---|---|---|
| Registry routes/UI | `registry/src/index.js`, `src/public/admin-registry/index.html`, `assets/registry_admin.js` | `operator_routes.js`, `operator_auth.js`, `public/operator/`, public landing |
| Registry persistence/auth | `registry/src/db.js`, `auth.js`, `config.js`, `http.js` | `enrollment_store.js`, `enrollment_service.js`, `managed_signatures.js`, versioned migrations |
| Verification / DREM | Registry routing and HTTP helper; trusted ingress | `endpoint_verifier.js`, bounded verification job worker / egress policy, endpoint generation and trust policy |
| Trust ranking | `registry/src/client_access_grants.js`, `federation_sessions.js`, `index.js`, `db.js`, `config.js`, Admin UI; abuse and Android consumers to audit | Shared rank/ceiling policy; preserve `verified` enum pending review; no silent legacy promotion |
| Bundle and activation | Old `buildRelayOnboardingBundle` and admin route | `onboarding_bundle.js`, `activation_service.js` |
| Relay identity and membership | `relay/src/app.js`, `config.js`, `db.js`, `storage.js`, `routes.js`, `routes_admin.js` | `relay_identity.js`, `membership_store.js`, `membership_service.js`, `enrollment_client.js` |
| Relay UI | `public/admin/dashboard.html`, `settings.html`, `peers.html`, `assets/admin.js` | `membership.html`, shared navigation updates |
| Heartbeat | `relay/src/registry_heartbeat_client.js`, `registry_request_signing.js`; Registry heartbeat path | Versioned signed heartbeat and directory projection |
| Packaging/operations | Both production guides/allowlists and preflight, Relay migrations and backup tools | Add files to explicit allowlists; protected state and key backup procedure; retain Docker-only install/update |
| Later client/federation | `client_access_grants.js`, `client_relay_sessions.js`, `registry_session_client.js`, `federation*.js`, Android (not in archive) | Separate designs and implementation plans |

Do not overload existing `admin_auth.js` with public accounts or reuse legacy HMAC as new signature verification. Reuse safe primitives, styling, auditing, storage transaction patterns and regression tests, not flawed authority semantics. Verify packaging of new source/static files and migrations for Registry as well as Relay.

## 14. Migration and operational safeguards

1. Establish reproducible Git baseline (commit + clean working tree excluding local archives); audit Android and reverse proxy/runtime configuration before integration. Never commit uploaded archives or secret values.
2. Add forward-only, backward-readable migrations where practical. Backup Registry SQLite using its supported consistent backup procedure and Relay PostgreSQL using Task 1 tooling; verify restore on isolated copies. Existing legacy directory records are explicitly `legacy_unverified` or equivalent eligibility exclusion, not automatically active new members. Preserve historical records/audit, policies and unrelated workloads.
3. Build new flow in development behind an explicitly controlled gate. If legacy enrollment endpoints remain temporarily for local compatibility tests, keep them isolated from new identities and directory eligibility. No external operator access to old export. New endpoints must never accept global secrets as fallback.
4. Cutover requires removal of old UI, API, generator, export tests expecting secrets, and heartbeat auto-enrollment path from managed production; tests must prove old route cannot export. Inventory dependencies on global secrets, rotate/retire them through a separately approved migration after compatibility is resolved; do not rotate blindly. Official Relay is currently reported healthy but un-enrolled; no legacy reconfiguration is necessary before development work.
5. Preserve operator account DB, membership, key files, `.env`, admin credential, events/cursors and volumes on package update. Test backup and restore of membership DB plus identity/key material separately (Task 1 PostgreSQL dump alone is not a key backup). Encrypt/restrict identity backups; restore only to intended installation and prevent simultaneous cloned identity use. If DB/key mismatch or lost key, disable managed participation, maintain local service health where safe, explicit recovery only.
6. Operator database restore is a separate security gate: old snapshots can resurrect credentials, sessions and status. Keep Operator access disabled until authoritative reconciliation is implemented and verified; no supported reconciliation utility yet. See [SQLite backup/restore runbook](../../server/registry/docs/registry_sqlite_backup_restore_runbook.md).
7. Production deployment after full relevant integration acceptance: coordinated Registry/Relay protocol versions, reverse proxy routes, Registry TLS and HTTPS-profile TLS, HTTP data-plane security gate, egress controls, secret retirement, pre-update backups, health/readiness and browser acceptance. Exercise outstanding ordinary remote redeployment acceptance from Task 1, with data/key/credential preservation and no automatic destructive rollback. Rollback must not resurrect old global export or revoked membership; restored Registry state requires security reconciliation before allowing managed traffic. Keep a documented forward-fix path.

## 15. Delivery plan and acceptance gates

E0–E5 remain the delivery sequence. The owner supplied E0 v0.2 commit `b4f3f57`, E1-A `6db4d17`, v0.3 `dfb69aa`, accepted regression checkpoint `749fe7b`, and E1-B `3f815f9` on `task/relay`. E1-C including Terms style and minimum password eight passed automated and manual acceptance (`2da0f1e`). Documentation reconciliation `f4b7b71` and persistent Development lifecycle `3f68492` were owner-reported committed and pushed. E1-D.1 passed owner Docker 24 headless suites and Chromium, preview migration and SQLite integrity checks; committed as `21590d0`. Existing account login after this migration was not explicitly reported. E1-D.2a Operator API passed Docker 2/2 focused groups, all 25 headless suites and Chromium; commits `21590d0` and `4236422` were pushed. E1-D.2b Admin API passed Docker 2/2 focused groups, 26 headless suites, Chromium and preview health; committed and pushed `f583c2e`. E1-D.3a passed 26 headless suites, 2/2 Chromium groups and 15/15 manual UI checks; committed `cb32102` (push not reported). E1-D.3b passed owner Docker 26 headless suites, 4/4 focused Admin groups, 3/3 Chromium groups and 11/15 manual checks; four manual checks were deferred and subsequently passed in E1-D.4. Commit `bab7947` reported locally; `f583c2e` is the reported remote tip, so `cb32102` and `bab7947` are not yet reported pushed. E1-D.4 adds a dedicated actual timer test; the owner reported two successful runs, all 27 headless suites, 3/3 Chromium groups and 10/10 final integrated checks on 2026-12-06. See the [Portal runbook](../../server/registry/docs/registry_operator_portal_runbook.md#9-e1-d4-integrated-acceptance). Preview rebuild/login immediately after E1-D.2a was not separately reported; later integrated persistence passed. The E1-D.4 final commit is pending. No public enrollment or production rollout until required gates pass.

| Phase | Deliverable | Gate / status |
|---|---|---|
| E0 | Baseline audit and design approval | v0.2 and v0.3 directions agreed; v0.4 documentation reconciliation |
| E1-A | Operator account foundation | Accepted; 42 reported Docker checks; commit `6db4d17` |
| Infrastructure / regression | Docker-only tests and legacy fixes | Accepted 21 headless suites at `749fe7b` |
| E1-B | HTTP authentication and durable quotas | Accepted 22 headless suites; commit `3f815f9` |
| E1-C | Landing and Operator Portal | Accepted 23 headless suites + one Chromium suite, manual functional/style review; My Relays placeholder only; `2da0f1e` |
| E1-C-DOC | Architecture, contracts and runbooks | Accepted and committed `f4b7b71` |
| Infrastructure | Persistent Development preview/test lifecycle | Accepted and pushed `3f68492`; stop/start account persistence and test SIGTERM verified; actual reboot not yet tested |
| E1-D | Owned registration records and admission foundation | Accepted in Development: E1-D.1–D.3b committed through `bab7947`; E1-D.4 27/27 headless suites, 3/3 Chromium groups, two actual maintenance runs and 10/10 integrated checks passed; final Git checkpoint pending; no verification/bundle |
| E1-E | Legacy Admin bundle removal | Pending; verify no global secret export and unrelated Admin behavior |
| E2 | Identity, signed local authorization, endpoint verifier | A/B distinct keys; all three profiles, declared ports, trusted observed IP, endpoint proof, anti-spam and SSRF tests; no bundle for unverified request |
| E3 | Bundle issuance and Relay Membership UI/activation | Owner-only signed JSON, preview, binding, single-use redemption, crash-safe activation |
| E4 | Signed heartbeat/directory and controlled lifecycle | No auto-enrollment; active/online eligibility; manual key rotation, DREM atomic endpoint reverification and trust ceilings, suspend/resume/revoke, leave, recovery and Registry key lifecycle tests |
| E5 | Integrated enrollment acceptance | Full development 1 Registry + 2 Relay flow, negative tests, restart/update/backup safety; old export inaccessible |
| Later | Client introduction, local sessions, federation, Android, production acceptance, docs | Separate design/implementation gates including protected HTTP sessions, endpoint rediscovery and trust-aware eligibility before enabling production federation |

### Acceptance evidence through E1-C (owner-reported, 2026-12-05)

- E1-A: three crypto tests, four foundation tests, legacy migration/signing/smoke/bundle checks passed in Docker with better-sqlite3 11.10.0, SQLite 3.49.2. Source changes and tests accepted.
- Baseline: 21 suites passed after correcting cross-component test context, trust-floor, abuse ranking and audit-export fixtures; Client Feedback startup fixture and additive `feedback_type` response correction. Git checkpoints `c5b1b42`, `eb5854f`, `62a6bfc`, `2f2e26a`, `749fe7b`.
- E1-B: three new groups covering ingress, durable quotas, HTTP lifecycle; full 22-suite regression passed. E1-C: one new portal HTTP group plus separate Chromium account journey. Final owner log after style/password update shows `=== ALL SUPPORTED HEADLESS REGISTRY TEST SUITES PASSED ===` and browser 1/1 PASS. These are 23 headless suites and one browser suite, not the integrated 48-scenario enrollment matrix.
- Manual owner checklist: ten items explicitly PASS (style, minimum password boundary, code download, login/logout, dashboard, password change, rotation, recovery, navigation/responsiveness); My Relays marked NOT VERIFIED with screenshot showing intended placeholder. Placeholder accepted within E1-C scope; no Relay listing functionality verified.
- Acceptance does not establish actual HTTPS reverse proxy, production capacity, complete accessibility, production preflight, Relay/Android integration or safe credential restore. A26 account portion and A25 account journey exercised; remaining integrated scenarios are not marked passed by these results.

### Acceptance evidence through E1-D (owner-reported, 2026-12-06)

- E1-D.4 maintenance: focused 1/1 PASS (subtest 60844.83218 ms) and full regression 1/1 PASS (60845.218814 ms). Both exercise the actual 60-second timer with the feature gate off in isolated disposable SQLite fixtures. The test checks expiry persistence, digest invalidation, exact terminal timestamp, single expiry audit, retention pruning with audit preserved, live control and account preservation, no Relay directory insertion, SQLite integrity and health.
- Full Docker regression: 27/27 headless suites; 3/3 Chromium groups (account, registration, Admin admission), zero failures. Focused Admin 4/4, registration HTTP 2/2 and foundation 11/11 also passed within the full run.
- Final integrated checklist: 10/10 PASS, including preview stop/start and health, timer/headless/browser results, two-Admin-tab revision conflict, Admin password after stop/start, Operator account and registration persistence, admission policy persistence and responsive layout. The four previously deferred E1-D.3b manual checks are now owner-confirmed PASS. See [registration contract §15](../contracts/RELAY_REGISTRATION_CONTRACT.md#15-e1-d4-integrated-acceptance) and Portal runbook §9.
- Acceptance scope is temporary registration and admission policy in Development only. No new application change in the closure patch; final Git commit remains to be recorded. E1-E is next. This is not full A01–A48 acceptance or public deployment approval; all production/security gates remain in force.

### Definition of Done — each subsequent milestone

Review architecture and precise contract before implementation; run applicable Docker-only tests and manual UI/operational acceptance; reconcile architecture, contracts, runbooks and evidence before closing; record explicit blockers, deferred release gates and Git checkpoint. Do not promote planned behavior to implemented status or silently change architecture decisions. Keep documentation-only changes separate where practicable. Owner review is required for revised design or policy, not merely for passing tests.

### 15.1 Acceptance matrix

| ID | Test | Expected |
|---|---|---|
| A01 | Fresh install | Healthy/ready; not enrolled; no heartbeat or managed peer warnings |
| A02 | Two operators, two Relays | Independent account access and keys; each sees only own resources |
| A03 | Owner registers real Relay, locally authorizes, passes callback | Verified; signed JSON offered only to owner |
| A04 | URL of someone else's Relay without admin authorization | No valid verification or bundle |
| A05 | Nonexistent endpoint / generic health response | Verification fails; no membership |
| A06 | Wrong nonce/key/audience/purpose, malformed signature | Reject, no side effect |
| A07 | Expired challenge, replay, duplicate concurrent requests | Bounded failure; single logical registration and verification outcome |
| A08 | Spam accounts, requests, target concentration | Quotas/429; no unlimited jobs or pending rows; existing heartbeat remains responsive |
| A09 | SSRF private/loopback/metadata/IPv6/rebinding/redirect | Block at application and egress layers; test no internal connection |
| A10 | Wrong operator attempts download/reissue | Reject without exposing resource existence or credentials |
| A11 | Tampered/expired JSON, foreign Relay key, untrusted Registry | Import rejected; current state unchanged |
| A12 | Valid preview, cancel | No activation or active membership change |
| A13 | Activate A and B with respective bundles | Exactly one active membership each; token consumed, receipt persisted |
| A14 | Reissue race / simultaneous activation / replay after restart | Atomic state transitions; no duplicate memberships; old token invalid |
| A15 | Crash/lost activation response | Authenticated receipt recovery, correct durable state |
| A16 | Signed heartbeat from unknown ID/old key/suspended member | Reject; no insert/update of identity or eligibility |
| A17 | Valid heartbeat, timeout, recovery | Online/stale/offline independently of membership |
| A18 | Heartbeat attempts key/endpoint change | Reject key/profile/port changes; IP observations trigger verification only, never direct commit |
| A19 | Suspend/revoke/leave and restart | No new introductions; local persisted state; no auto-reactivation |
| A20 | Registry outage / bounded retries | No crash, retry storm or false revocation; local service continues; later session behavior tested separately |
| A21 | Update/restart/backup restore drill | Stable identity, membership, Admin credentials and event data; cloned/mismatched identity fails closed |
| A22 | Registry Admin old bundle endpoint/UI | Not available in new production mode; no global secrets returned; other admin functions pass |
| A23 | Regression | Task 1 packaging/preflight/operations, Registry unrelated features, Relay security, group authorization, existing data-plane tests pass |
| A24 | Audit/log inspection | Safe actors and transitions recorded; no tokens, passwords, keys or bundle contents |
| A25 | Browser acceptance | Landing → account → registration → local authorization → download → import → active → heartbeat visible in both consoles |
| A26 | Username/password recovery and regeneration | Codes shown once; hash-only storage, single redemption, old sessions/codes revoked as applicable; no email dependency; memberships unchanged |
| A27 | Admission modes and mode transition | Open auto-admits only verified; manual approval cannot bypass verification; closed blocks new attempts; no automatic active-member suspension |
| A28 | Second Federation import while current/suspended/leave-pending | Reject without replacing state or credentials |
| A29 | Manual rotation and lost response | Old/new proof plus independent authorization; one new key version, old key denied; receipt recovery survives restart |
| A30 | Missing/compromised key or mismatched backup | Managed auth blocked; restore verified original or revoke and re-enroll; no portal-only key overwrite |
| A31 | Controlled port/profile/domain change | Explicit authorization, fresh endpoint proof and atomic commit; no automatic downgrade |
| A32 | Offline leave, reconnect and retry | Local managed work stops; durable pending state; idempotent terminal closure; preserve data and identity |
| A33 | Registry signing key transition/recovery | Valid planned transition accepted; unknown key or untrusted bundle rejected; explicit emergency trust recovery |
| A34 | Production/development profile isolation | Production rejects dev config; dev allows only explicit destinations and trusted test anchors; signatures and replay checks unchanged |
| A35 | Registration workload isolation | Bounded native quotas and worker capacity across restart; legitimate enrolled heartbeats remain responsive |
| A36 | Suspended member resume/revoked member retry | Resume requires explicit authorized action; revoked/left terminal state cannot be silently reactivated |
| A37 | Domain HTTPS, IP HTTPS, IP HTTP enrollment | All profiles can enroll with valid proof; ceilings Trusted, Secure, Community respectively; no automatic trust elevation beyond administrative policy |
| A38 | Dynamic IP changes with stable approved port | Signed heartbeat observes new candidate; old endpoint excluded; successful verification atomically publishes new endpoint, identity/membership unchanged |
| A39 | Failed verification / reassigned IP / CGNAT | No new introductions or credential forwarding; membership preserved; bounded retry |
| A40 | Concurrent IP changes and delayed verifier response | Only latest authorized generation can commit; no stale result after revoke/rotation/profile change |
| A41 | Forged forwarded header or IP hint, malicious port | Cannot redirect verification to arbitrary host/port; trusted ingress and egress limits apply |
| A42 | IP HTTPS certificate mismatch/expiry and reissue | Reject until valid certificate matches new IP; no downgrade; recover without re-enrollment |
| A43 | Domain DNS changes or TLS validity failure | Same hostname and identity retained; safe DNS resolution and fresh proof; block stale/unverified destinations |
| A44 | Trust ranking and abuse demotion | Existing rank mapping/policies tested; ceiling enforced, lower admin trust persists through reverify; unknown values fail closed |
| A45 | HTTP verification transcript tamper/replay | Reject; no credentials transmitted in probe; SSRF controls same as HTTPS |
| A46 | HTTP data-plane eligibility and reconnect | No plaintext bearer/session/peer secrets; secure channel and identity verification required before session use; resolve same Relay ID after IP change |
| A47 | Heartbeat accepted but inbound port unreachable | Availability distinct from endpoint status; periodic bounded check withdraws eligibility |
| A48 | IP change before activation | Stale bundle cannot activate; fresh verification/reissue required |

Tests must include real integration with SQLite/PostgreSQL and two Relay instances, not only mocks. Use test-specific keys and network policy. Existing baseline test expectations for legacy export/heartbeat must be replaced or quarantined deliberately, not blindly deleted. No VPS rollout until production-relevant trust/auth and subsequent federation/client integration gates pass.

## 16. Decision register / owner review

All 15 architecture directions were agreed at v0.2; the owner subsequently revised the endpoint direction on 2026-12-05 and agreed to continue with the three-profile model. EN-12 through EN-15 below incorporate that amendment; EN-09 endpoint snapshot semantics are clarified. Proposed technical details remain subject to review. This does not freeze illustrative implementation details or authorize production rollout.

| ID | Decision | Status |
|---|---|---|
| EN-01 | Self-service public Registry Operator Portal | Agreed |
| EN-02 | Remove Registry Admin bundle issuance/download; no global secret export | Agreed |
| EN-03 | Target Relay verification before bundle; local authorization and endpoint challenge | Agreed |
| EN-04 | JSON bundle import in Relay Admin | Agreed |
| EN-05 | Ed25519 locally generated identity; stable Relay ID | Agreed |
| EN-06 | A — Username + Password + Recovery Codes; no mandatory email | Agreed |
| EN-07 | B — Configurable Admission Policy; default open | Agreed |
| EN-08 | A — Single Federation Only; no multi-federation abstraction | Agreed |
| EN-09 | B — Signed JSON + One-time Activation Token | Agreed |
| EN-10 | C — Hybrid Persistent Storage; protected key files, PostgreSQL Relay state, SQLite Registry state | Agreed |
| EN-11 | A — Native Multi-layer Protection; no CAPTCHA integration | Agreed |
| EN-12 | Revised — Domain HTTPS recommended; public IP HTTPS and HTTP supported; ordered endpoint trust ceilings; Registry HTTPS mandatory; isolated Development | Agreed direction (v0.3) |
| EN-13 | Revised — Direct Ed25519 signed heartbeat; update-only availability and IP observations, no direct endpoint mutation | Agreed direction (v0.3) |
| EN-14 | B — Controlled Credential & Membership Lifecycle + automatic verified IP-only update | Agreed direction (v0.3) |
| EN-15 | Registry Introduction & Relay-local Sessions; approximately one-month token; identity-bound endpoint rediscovery and secure HTTP session gate | Agreed direction; session details deferred |

### 16.1 Remaining technical specification checkpoints

| Checkpoint | Scope |
|---|---|
| Before E1-D | Close E1-C documentation checkpoint; review admission transitions, ownership/schema, quota and pending-row bounds, registration API/UI and endpoint profile/trust naming; existing account/HTTP contracts recorded |
| Before E2 | Key encoding, identity initialization, signed transcript format and vectors, challenge state and TTL, development trust bootstrap, trusted ingress/IP discovery, DNS/egress and custom port policy, HTTP signed proof, IP TLS verification, bounded verification |
| Before E3 | Bundle canonicalization/schema, activation token validity vs verification freshness, single-membership constraints, receipt and crash recovery, protected persistence |
| Before E4 | Heartbeat payload/nonce ledger, availability thresholds, DREM candidate generations, freshness/retry, trust ceiling and legacy rank mapping, rotation/leave/recovery/endpoint operations, Registry key transitions, revocation semantics |
| Before E5 | Full integrated acceptance, backup consistency, legacy migration and regression, operational tests |
| Later Task 2 | Client and peer session protocols, secure HTTP channel gate, identity-bound endpoint rediscovery, Android compatibility, revocation freshness/offline limits, production acceptance, network documentation |

Future enrollment numerical parameters in section 9 are not owner-approved production defaults; implemented account limits are recorded separately and remain subject to production capacity testing. In particular, earlier discussion used different availability thresholds; retain v0.1 illustrative 3/10 missed intervals for review, not a finalized value. Activation token lifetime is a maximum and cannot override verification freshness. The proposed offline-leave closure gate, dual-channel rotation authorization, and development test-key pinning are conservative design details for review, not new owner-approved decisions.

## 17. Limitations and evidence status

v0.4 reconciles the exact v0.3 document with a reconstruction from the original server archive (SHA-256 rechecked) plus all eleven accepted/applied E1-A–E1-C and regression/testing patches, and owner-supplied Docker logs and manual checklist. This is not a fresh Git checkout of the owner's machine. No new runtime testing or production inspection was performed during this documentation-only revision. E1-C commit `2da0f1e` and subsequent checkpoints through `bab7947` are owner-reported. v0.5 is based on a source-only reconstruction from the original archive and 19 applied patches, plus owner Docker logs and manual reports. Actual repository equivalence is not independently verified. The E1-D.4 patch adds only test infrastructure and documentation; no application or production configuration change. The owner subsequently supplied passing Docker maintenance/regression logs and the completed integrated checklist on 2026-12-06. The final documentation-only closure reconciles the applied draft using original archive documentation, the exact v0.3 architecture and relevant Markdown patch hunks; it does not independently inspect the live checkout or rerun Docker.

The account and portal boundaries described as implemented were accepted in isolated Development. Legacy Admin export and heartbeat remain until cutover; full enrollment, Relay identity, DREM, secure HTTP sessions, trust ceiling enforcement, production proxy/capacity, durable lifecycle audit and restore reconciliation tooling remain open. Secure is a display label for existing `verified`, not an enum migration. Custom port policy, ingress/egress proof, candidate generations and certificate tooling remain proposed; no ACME integration is implied. Task 1 ordinary live remote update and full disaster recovery remain unverified as previously recorded. Existing network protocol documents remain unchanged until relevant implementation and acceptance. Docker-only development testing is accepted; standalone packaging still has a host Node dependency to audit separately. Project remains research/experimental, source only; no public APK or production enrollment authorization.
