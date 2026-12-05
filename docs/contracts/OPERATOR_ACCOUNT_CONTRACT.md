# PeerMesh — Registry Operator Account Contract

Version 1.0 (E1-A–E1-C accepted development behavior, 2026-12-05).
Architecture: [Managed Relay Enrollment](../designs/MANAGED_RELAY_ENROLLMENT_ARCHITECTURE.md).
Operational and wire references: [HTTP API](../../server/registry/docs/registry_operator_auth_api.md), [Portal](../../server/registry/docs/registry_operator_portal.md), [Runbook](../../server/registry/docs/registry_operator_portal_runbook.md).

## Boundary and implementation

An Operator Account is a prospective Relay owner's Registry account, not a Registry Administrator, Relay local administrator, Relay identity, or Federation membership. Account creation grants no Relay membership or trust. No email/phone or external recovery service. `operator_auth.js`, `operator_store.js`, `operator_passwords.js`, `operator_recovery.js` implement the account boundary; `operator_http.js`, `operator_http_security.js`, `operator_rate_limits.js` implement its HTTP boundary. `index.js` creates shared service instances. No reuse of legacy Admin auth or legacy forwarded-IP helper. Relay ownership records and authorization for enrollment are not implemented yet.

## Credential invariants

| Property | Implemented contract |
|---|---|
| Operator ID | UUID v4, independent of username |
| Username | ASCII `[A-Za-z0-9_.-]`, 3–32 characters, lowercase normalization, unique NOCASE; no trimming |
| New password | 8–128 well-formed Unicode code points, at most 512 UTF-8 bytes; exact value, no normalization, trim or composition rules |
| Existing password verification | 1–128 code points within same byte/well-formed bounds; compare exact value against stored hash |
| Password KDF | Async native scrypt N=32768, r=8, p=3, maxmem=64 MiB; random 16-byte salt, 32-byte key; fixed encoding `scrypt$32768$8$3$<salt-hex>$<key-hex>`; timing-safe comparison |
| KDF capacity | Two in flight per service by default, fail busy rather than queue; work factor/capacity provisional pending production benchmark |
| Recovery | Ten independent 128-bit random codes, four groups of eight hex digits, case-insensitive; SHA-256 purpose-separated digest only |
| Session | 32 random bytes as lowercase hex, purpose-separated SHA-256 digest in DB; absolute eight-hour expiry, at most ten active sessions per account |
| CSRF | HMAC-SHA256 derived using session secret and fixed purpose string, no separate DB column; timing-safe verification |

Long unique passphrases recommended. Minimum eight is an explicit owner change from 15; no claim that it is sufficient for every threat model. No MFA or password breach screening is implemented. Unknown/suspended accounts follow generic credential errors; well-formed login uses dummy KDF when account missing. Registration can reveal username availability; do not claim complete enumeration resistance.

## Persistent schema (SQLite)

Source of physical DDL: `src/operator_store.js` and `src/operator_rate_limits.js`, called by `openDatabase()` in `src/db.js`; additive repeatable migration, no reset. Times are integer Unix seconds.

| Table | Columns / constraints |
|---|---|
| `operator_accounts` | `operator_id` TEXT PK, `username` TEXT unique NOCASE, `password_hash`, `status` active/suspended, `auth_version` and `recovery_generation` integers >=1, `created_at`, `updated_at` |
| `operator_sessions` | `session_digest` TEXT PK, `operator_id` FK cascade, `auth_version`, `created_at`, `expires_at` > created_at, nullable `revoked_at`; owner and expiry indexes |
| `operator_recovery_codes` | `code_id` INTEGER PK, `operator_id` FK cascade, `code_digest`, `generation`, `created_at`, nullable `consumed_at`, `revoked_at`; unique owner/digest, owner/generation index |
| `operator_rate_limits` | `bucket_key` TEXT PK (scoped digest), `expires_at`, `attempts` > 0; expiry index |

No plaintext credentials, raw browser session token or CSRF token stored in these tables. Hashes/digests and metadata remain sensitive; protect DB and backups. Existing Relay directory/schema remains independent. Do not manipulate these records through ad hoc production SQL.

## State transitions and atomicity

| Action | Required effect |
|---|---|
| Register | Account and ten recovery digests inserted in one immediate transaction; duplicate username cannot create partial codes; no automatic login |
| Login | Active account and matching password; store rechecks auth version after KDF, checks cap, persists fresh digest; HTTP login revokes previous supplied session on success |
| Authenticate | Digest matches unrevoked, unexpired session and active account with equal auth version |
| Logout | Revoke only current digest |
| Recover | Validate current generation and unconsumed/unrevoked digest; compute new hash outside transaction; atomically consume one code, change hash, increment auth version and revoke all sessions; other unused current-generation codes remain valid |
| Change password | Session + current password; transaction rechecks session/version, replaces hash, increments auth version, revokes all sessions |
| Rotate recovery codes | Session + current password; atomically recheck session/version/generation, revoke unused codes, increment generation, persist ten new digests; does not revoke sessions by itself |
| Suspend/resume | Internal store only; status transition increments auth version and revokes sessions; suspended account cannot login/recover; resume does not restore sessions. No exposed Admin UI/API for this action yet. |

Return plaintext recovery codes only after successful creation/rotation. They are not retrievable later. No automatic retry on ambiguous response. No administrator bypass or email recovery. If password and all valid recovery codes are lost, recovery is unavailable in current implementation. Password recovery does not change Relay keys/memberships (future boundary). Bounded maintenance prunes expired/revoked sessions and consumed/revoked codes older than 30 days; quota pruning separate.

## HTTP and browser contract

The linked HTTP API document is normative for exact routes, bodies, errors, cookies and quota defaults. Seven routes under `/operator/api/auth/`: register, login, session, logout, recover, password, recovery-codes/rotate. Default-off `REGISTRY_OPERATOR_API_ENABLED`; proxy mode requires canonical HTTPS origin and exact trusted immediate peer plus validated single forwarded address/proto. Loopback mode only isolated Development/test. POST requires JSON, exact Origin and `X-Operator-Request: 1`; authenticated mutations additionally use session-bound CSRF. Body limits and fixed-window durable quotas enforced before costly KDF. Cookie `registry_operator_session`: Path=/operator, HttpOnly, SameSite=Strict, Secure in proxy mode, no Domain. Session GET returns redacted identity/CSRF/expiry; no bearer token in JSON. Recovery/rotation codes intentionally returned once. `no-store` responses; no cross-origin API or external frontend assets. Protected pages use server-side session check. Login/password/recovery responses and UI must not expose unrelated account details. Current password is immediate reauthentication for sensitive operations, not reusable elevation.

## Acceptance and remaining gates

E1-A 42 reported Docker checks; E1-B 22 headless suites; E1-C final 23 headless suites plus one Chromium suite and manual account journey accepted by owner, including eight-character minimum. See Architecture §15 for evidence and scope. No live production proxy/capacity test, account lifecycle durable audit, restore security reconciliation tooling, Relay ownership or admission/verification yet. Keep feature disabled publicly. Restoring an older DB may resurrect revoked sessions, used codes, prior password hashes or status; follow the runbook and keep account access disabled until reconciled. A backup alone does not establish safe credential recovery.
