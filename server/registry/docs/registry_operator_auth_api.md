# Registry Operator Authentication API (E1-B)

Accepted Development implementation for Managed Relay Enrollment (architecture v0.4).
This is not a public production rollout. E1-C Portal is implemented; Relay enrollment,
legacy bundle removal, signed endpoint proof, and DREM are separate milestones.
Do not enable the new API on the public Registry before the integrated release gate.

## Configuration and ingress boundary

`REGISTRY_OPERATOR_API_ENABLED=0` (default) hides the new API (404); existing
Registry Admin and legacy network endpoints are unchanged. To exercise proxy mode
in isolated tests, set `REGISTRY_OPERATOR_API_ENABLED=1`, an exact canonical
`REGISTRY_OPERATOR_ORIGIN` (HTTPS, no trailing slash), and
`REGISTRY_OPERATOR_TRUSTED_PROXIES` (comma-separated exact immediate socket peer IPs,
not CIDRs or hostnames). `REGISTRY_OPERATOR_INGRESS=proxy` is the default.

The reverse proxy must terminate valid TLS, restrict upstream reachability to the
trusted ingress, preserve the configured Host, and **overwrite** both
`X-Forwarded-For` with exactly one validated client address and
`X-Forwarded-Proto` with `https`. Do not append untrusted client forwarding headers.
If a CDN/multi-hop deployment is used, authenticate the actual ingress and resolve
its address chain there; this module does not trust a multi-hop chain. A Docker
bridge/gateway address is not safe to trust unless all access from that address is
restricted to the controlled proxy. Do not simply allowlist a subnet. Exact IP
matching, header checks and canonical origin cannot compensate for an incorrectly
configured proxy. Real reverse proxy/TLS and Docker network validation are release gates.
This config is separate from the legacy requestSourceIp helper. The legacy helper
is not safe for new enrollment routes and must not be reused for them.

For isolated Development/test only, `REGISTRY_OPERATOR_INGRESS=loopback` requires
`NODE_ENV=test` or `development`, `HOST=127.0.0.1`, and an origin of
`http://127.0.0.1:<PORT>` (exact canonical origin). It ignores forwarded IP headers
and omits Secure on the development cookie. Do not use this profile for deployment.
The normal Production Dockerfile is not modified by E1-B.

## HTTP contract

Base: `/operator/api/auth/`. Exact paths; no query string, cross-origin CORS,
redirects or method overrides. Mutations require POST, Content-Type
`application/json` (UTF-8), exact Origin and `X-Operator-Request: 1`. For browser
requests, Sec-Fetch-Site, if supplied, must be `same-origin`. This pre-authentication
CSRF boundary does not depend on a session cookie. Authenticated mutations also
require `X-CSRF-Token` from the session. The session GET may omit Origin (normal
same-origin browser GET); if supplied it must match. All API responses are no-store.
Bodies are bounded to 4096 bytes and 5 seconds, compressed bodies are rejected.
JSON objects must contain exactly the documented string fields (logout `{}`).

| Method/path | Request | Success |
|---|---|---|
| POST register | username, password | 201 operator, recovery_codes; no login |
| POST login | username, password | 200 operator, csrf_token, expires_at; cookie |
| GET session | session cookie | 200 operator, csrf_token, expires_at |
| POST logout | {} | 200; revoke current session, clear cookie |
| POST recover | username, recovery_code, new_password | 200; revoke all account sessions |
| POST password | current_password, new_password | 200; revoke all account sessions, clear cookie |
| POST recovery-codes/rotate | current_password | 200 recovery_codes; replace old codes |

Operator passwords set during registration, password change or recovery must
contain 8–128 Unicode code points (well-formed Unicode, maximum 512 UTF-8 bytes).
Existing credentials remain valid; login verifies the exact supplied password.
Long, unique passphrases are recommended; reducing the minimum from 15 to 8
increases the risk of guessing weak passwords. KDF and rate limits are unchanged.

Success includes `ok: true`; `operator` contains only `id` and `username`.
Failure includes `ok: false, error: {code}`. 401 for validly formed invalid
credentials/recovery or absent/invalid authenticated session; 403 for failed
origin/CSRF/ingress; 409 registration_unavailable (username availability cannot
be fully hidden with self-service registration); 429 rate_limited with Retry-After;
503 authentication_busy with Retry-After. Invalid input gives 400, 405 method,
413 oversized, 415 media type, 408 body timeout. No raw credentials in response
except the intentionally single-display recovery codes and HttpOnly session cookie.

Cookie: `registry_operator_session`, Path=/operator, HttpOnly, SameSite=Strict,
Secure in HTTPS proxy mode, no Domain, eight-hour absolute TTL. Login creates a
fresh token; a previously supplied active session is revoked on successful login.
Session token is not returned in JSON. The CSRF token is session-bound. Recovery
and password change revoke all old sessions. Sensitive password and recovery code
rotation actions require current password in that same request (immediate reauth,
no reusable elevated session). Future bundle issuance requires its own reauth design.
Do not persist recovery codes or CSRF tokens in localStorage or logs. An operator
should save recovery codes securely before leaving the registration/rotation screen.

## Persistent admission budgets (provisional)

The additive `operator_rate_limits` table stores SHA-256 scoped bucket keys,
expiry and attempt count. These digests are not anonymized personal data. Fixed
windows start at first attempt and use SQLite immediate transactions. Earlier
buckets are charged even when a later bucket rejects. All counters persist over
restart; expiration and bounded pruning do not depend on the in-memory session.
IPv4 uses the normalized address; IPv6 uses /64 to reduce easy address rotation.

| Scope | Budget |
|---|---|
| All eligible auth API requests | 120/min global; 30/min per IP bucket |
| Registration (well-formed) | 60/hour global; 3/hour per IP bucket |
| Login (well-formed) | 15/15min per IP; 10/15min per normalized username |
| Recovery (well-formed) | 15/15min per IP; 10/15min per normalized username |
| Password/rotation | 15/15min per IP; 5/15min per authenticated account |

At most 20,000 bucket rows; new keys fail closed if still full after bounded
expired-row pruning. Maintenance removes up to 500 expired quota rows per minute
and prunes E1-A expired/revoked credentials. E1-A asynchronous scrypt concurrency
remains 2 per Registry process; no queued KDF backlog.

These values are implementation defaults, not capacity measurements. Fixed-window
limits allow boundary bursts; shared IPs and distributed abuse can temporarily
exhaust budgets (including targeted username throttling). Production requires
load/abuse testing, proxy-level connection/request limits, quota tuning and review
of account retention/Sybil controls. Do not treat this as comprehensive DDoS protection.
Request logging records method/path/status, not bodies, cookies or secrets; new
handler unexpected errors are sanitized. Durable operator lifecycle audit and
operator-to-Relay authorization remain later enrollment work.

## Docker-only acceptance

From `server/registry`: `./test.sh test:operator-http`, then `./test.sh --all`.
This adds a 22nd headless suite without changing `--e1a`. The test uses temporary
SQLite databases, test credentials, and a loopback Registry subprocess. Synthetic
proxy headers test the application boundary; no real certificate/NGINX/production
host is used. E1-C Chromium and manual UI acceptance passed in local loopback mode; real HTTPS proxy/cookie behavior and production capacity remain release gates. See [Portal runbook](registry_operator_portal_runbook.md). Account schema and lifecycle are recorded in the project-level Operator Account Contract; this document remains the standalone wire reference.
