# Registry Operator Portal — Development & Operations Runbook

E1-A–E1-C accepted development baseline (2026-12-05). Read [API contract](registry_operator_auth_api.md), [Portal guide](registry_operator_portal.md), [Docker testing](registry_docker_testing.md) and [backup/restore](registry_sqlite_backup_restore_runbook.md). This is not a public deployment authorization. Registry Admin is separate; managed Relay enrollment remains unavailable.

## 1. Isolated manual preview (accepted local workflow)

From the full Development checkout, not the standalone production package:

```bash
cd ~/projects/peermesh-app/server/registry
docker build --tag peermesh-registry:dev-ui-preview --file Dockerfile .
ss -ltn 'sport = :18090'
```

If port occupied, identify the listener before proceeding; do not stop unrelated services. The following Linux-host preview uses host network deliberately for actual loopback ingress, **not** the normal isolated automated test network. It has no mounts, no runtime credentials, no persistent DB; only use locally on a trusted Development machine. Bind strictly to 127.0.0.1 and use exact origin. Do not use a public bind or production DB.

```bash
docker run --rm -it \
    --name peermesh-registry-ui-preview \
    --network host --read-only --cap-drop ALL \
    --security-opt no-new-privileges \
    --tmpfs /tmp:rw,nosuid,nodev,mode=1777 \
    --env HOME=/tmp --env NODE_ENV=development \
    --env HOST=127.0.0.1 --env PORT=18090 \
    --env REGISTRY_DB_PATH=/tmp/registry-preview.sqlite \
    --env REGISTRY_ADMIN_USERNAME=preview-admin \
    --env REGISTRY_OPERATOR_API_ENABLED=1 \
    --env REGISTRY_OPERATOR_INGRESS=loopback \
    --env REGISTRY_OPERATOR_ORIGIN=http://127.0.0.1:18090 \
    --entrypoint sh peermesh-registry:dev-ui-preview -ec '
        export REGISTRY_ADMIN_PASSWORD_HASH="$(node -e "
            const c = require(\"node:crypto\");
            const salt = c.randomBytes(16);
            const key = c.scryptSync(c.randomBytes(32), salt, 32);
            console.log([\"scrypt\",16384,8,1,salt.toString(\"hex\"),key.toString(\"hex\")].join(String.fromCharCode(36)));
        ")"
        exec node src/index.js
    '
```

The random Admin hash is only to satisfy startup; no known Admin password is supplied. Operator accounts are separate. From a second terminal:

```bash
curl -fsS http://127.0.0.1:18090/healthz
```

Open `http://127.0.0.1:18090/` in a private browser window (not localhost). Use test-only credentials. Health expected `status: ok`, `role: registry`; root serves landing when enabled. Do not forward the port. For a 403, verify exact origin/host, loopback peer and mode; for 404 or `/admin` redirect verify feature gate and image freshness. Inspect `docker logs peermesh-registry-ui-preview` for startup errors; avoid capturing secrets. If port unavailable, change PORT and ORIGIN together and use that exact URL.

Stop with Ctrl+C or `docker stop peermesh-registry-ui-preview`. Container and temporary account DB disappear. Rebuild image and rerun after changes; recreate test accounts. Clear preview cookies or use fresh private window. Delete downloaded test recovery-code files when done. No production impact is intended; host networking is an explicit preview-only exception.

## 2. Account operations

- Create Account: 3–32 ASCII username, password >=8 code points; longer unique passphrase preferred. Confirm password, save all ten recovery codes offline or in a trusted password manager, acknowledge, then login. Download is plaintext; do not upload, email, log or share it.
- Login, Overview, My Relays, Account: session persists across reload; My Relays is a placeholder, no actual Relay records. Logout invalidates current session. Direct protected navigation without valid session redirects to login.
- Change password: current and new password, confirmation; all sessions revoked, sign in again. Recovery: username, one unused current-generation code and new password; code consumed, all sessions revoked; sign in again. Remaining unused codes stay valid. Rotate codes: current password, acknowledgement, save new ten codes; all older unused codes invalidated. Rotation alone does not revoke other sessions.
- Lost codes but password known: log in and rotate codes. Lost password but valid unused code available: use recovery. Lost both: no supported account recovery/administrator override. No email reset. Do not assign a new operator to existing Relay ownership by hand; ownership lifecycle is future work.
- Uncertain response during registration/rotation: operation may have committed. Do not automatically resubmit. Try normal login if password known; rotate from authenticated settings if codes lost. Do not infer an operation failed from a browser timeout. If login/recovery fails, check the input and wait for any Retry-After; do not repeatedly retry.

## 3. Security incidents and maintenance

Known compromised password/session: from a trusted environment change password (or recover using an unused code), then rotate recovery codes; verify previous credentials no longer work. If password and codes are compromised or account cannot be accessed, restrict Operator ingress and escalate to authorized Registry Administrator. The internal suspended/active store transition exists but **no supported Admin API/UI or operational CLI** for individual suspension/resume exists yet. Do not invent an endpoint or edit live credential tables. Use incident handling and keep the feature inaccessible until reviewed. Password changes do not revoke future Relay memberships by themselves.

429: respect Retry-After, avoid retry loops; quotas persist after restart, shared NATs may be affected. 503 authentication_busy: wait, inspect resource/load metrics; do not disable limits. 401: reauthenticate; 403: check origin, CSRF and proxy; 409 registration_unavailable: choose another username if appropriate. No raw passwords, codes, cookie values or credential DB rows in diagnostic tickets.

## 4. Automated and manual acceptance

From `server/registry`:

```bash
./test.sh --all && ./test.sh --operator-browser
```

Expected 23 headless suites plus one Chromium suite at this checkpoint. Browser runner separate from `--all`. Verify landing/Terms styling, 8 accepted and <8 rejected, codes display/download/acknowledgement, login/logout, dashboard, expected My Relays placeholder, password change, rotation, recovery, navigation and responsive layout. Never share screenshots of real secrets. Record results and commit ID, not credentials. Full enrollment and actual HTTPS ingress are not tested by these commands.

## 5. Production release hold / restore safety

Keep `REGISTRY_OPERATOR_API_ENABLED=0` (default) on public Registry; do not change production env now. With disabled gate, root retains legacy `/admin` redirect, operator pages/assets/API return 404. This does not remove legacy Admin bundle export, which remains a later cutover gate. Existing Registry Admin and network operations are separate. Before authorized rollout validate canonical HTTPS ingress, actual immediate proxy allowlist, overwritten forwarding headers, upstream isolation, TLS/cookies and browser behavior; check load/abuse bounds, lifecycle audit, account retention, supported suspension/recovery, backup and restore reconciliation, and later enrollment gates. No loopback profile in production. Do not expose Admin through a changed proxy policy.

Backups contain hashes, session digests, recovery code digests, account state and rate limits. Restore from old snapshot can reactivate revoked/consumed credentials and old passwords. Follow linked backup runbook's mandatory reconciliation hold; no supported restore-safe operator credential reconciliation utility exists yet. Do not enable public Operator access after restore merely because health/readiness passes. Before release, implement and test an approved reconciliation procedure using current authoritative evidence; if unavailable remain disabled. Retain existing separate network revocation reconciliation requirements.
