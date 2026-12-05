# Registry Operator Portal — Development & Operations Runbook

E1-A–E1-C accepted development baseline (2026-12-05). Read [API contract](registry_operator_auth_api.md), [Portal guide](registry_operator_portal.md), [Docker testing](registry_docker_testing.md) and [backup/restore](registry_sqlite_backup_restore_runbook.md). This is not a public deployment authorization. Registry Admin is separate; full managed Relay enrollment remains unavailable. E1-D.2a Operator registration and E1-D.2b Admin admission APIs are Docker accepted. E1-D.3a adds candidate Operator registration UI, not Admin UI or verified membership.

## 1. Persistent local preview and interactive test workspace (Development helper)

From the full Development checkout (`server/registry/`), use `./start-dev.sh` and `./stop-dev.sh`. These helpers are separate from the project-wide `server/start.sh` / `server/stop.sh` and the Registry standalone production scripts. They do not start, stop or change the existing Compose stack or its DB.

```bash
./start-dev.sh                 # start both; reuse existing images, build if missing
./start-dev.sh --build         # rebuild from current source, replace changed containers
./stop-dev.sh                  # stop both; retain named volume and images
./start-dev.sh preview         # only the persistent Portal preview
./start-dev.sh test            # only the interactive test workspace
./stop-dev.sh test             # stop only the interactive workspace
```

The preview container `peermesh-registry-dev-preview` serves the same exact loopback origin `http://127.0.0.1:18090/`. Its dedicated Docker volume `peermesh-registry-dev-preview-data` contains `/app/data/registry.sqlite` and SQLite sidecar files; accounts and unexpired sessions survive stop, reboot and image replacement. No production credentials or databases are mounted. The Admin hash is random per startup, as before; this is an Operator-only preview. Do not use real credentials. The test workspace `peermesh-registry-dev-test` uses `peermesh-registry:dev-test`, no network, no published ports, no volume, read-only root and temporary `/tmp`. Open with `docker exec -it peermesh-registry-dev-test sh`. Its transient files and active test processes do not survive stop/reboot. The workspace uses Docker `--init` for signal forwarding; the next start replaces a helper-owned workspace created without init even when its image ID is unchanged. Both helpers use `docker stop --timeout 20`. A SIGTERM exit (143) from the idle workspace is acceptable; investigate repeated exit 137. Official acceptance still uses fresh `./test.sh --all` and `./test.sh --operator-browser`, never the interactive workspace. Restart policy is `no`; run the helper again after reboot. No automatic startup is configured. Do not run the helpers concurrently, and stop any interactive test command before replacing the workspace. Do not remove/prune the named preview volume if you want to retain its data.

**One-time migration of an existing temporary preview:** Before reboot or stopping the old `peermesh-registry-ui-preview` container, close its browser tabs and stop all requests, then run:

```bash
./start-dev.sh --migrate-preview --build
```

This requires the exact old live temporary preview. The helper takes a SQLite online backup, transfers it through a private temporary host file, validates integrity and imports without overwriting an existing target DB. Only after successful import does it stop the old auto-remove container. The snapshot preserves committed state at backup time; no new requests should be made during migration. If migration fails, do not delete the old container or the new volume; inspect the error first. If the old container has already stopped, its tmpfs DB cannot be recovered by these scripts. In that case start normally and create a new test account. The new persistent preview is a separate Development runtime, not yet integrated with the project's two-Relay Compose network. Integration and actual HTTPS ingress remain later work.

## 1a. Original disposable manual preview (alternative, do not run concurrently)

Use only when a disposable preview is explicitly desired and the persistent preview is stopped. From the full Development checkout, not the standalone production package:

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
- Login, Overview, My Relays, Account: session persists across reload; My Relays provides temporary registration records in E1-D.3a; it is not a verified Relay membership list. Logout invalidates current session. Direct protected navigation without valid session redirects to login.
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

Expected 26 headless suites and two Chromium test groups at E1-D.3a (26 headless and one Chromium group accepted at E1-D.2b). Browser runner separate from `--all`. Verify landing/Terms styling, 8 accepted and <8 rejected, codes display/download/acknowledgement, login/logout, dashboard, My Relays registration journey (§7), password change, rotation, recovery, navigation and responsive layout. Never share screenshots of real secrets. Record results and commit ID, not credentials. Full enrollment and actual HTTPS ingress are not tested by these commands.

## 5. Production release hold / restore safety

Keep `REGISTRY_OPERATOR_API_ENABLED=0` (default) on public Registry; do not change production env now. With disabled gate, root retains legacy `/admin` redirect, operator pages/assets/API return 404. This does not remove legacy Admin bundle export, which remains a later cutover gate. Existing Registry Admin and network operations are separate. Before authorized rollout validate canonical HTTPS ingress, actual immediate proxy allowlist, overwritten forwarding headers, upstream isolation, TLS/cookies and browser behavior; check load/abuse bounds, lifecycle audit, account retention, supported suspension/recovery, backup and restore reconciliation, and later enrollment gates. No loopback profile in production. Do not expose Admin through a changed proxy policy.

Backups contain hashes, session digests, recovery code digests, account state and rate limits. Restore from old snapshot can reactivate revoked/consumed credentials and old passwords. Follow linked backup runbook's mandatory reconciliation hold; no supported restore-safe operator credential reconciliation utility exists yet. Do not enable public Operator access after restore merely because health/readiness passes. Before release, implement and test an approved reconciliation procedure using current authoritative evidence; if unavailable remain disabled. Retain existing separate network revocation reconciliation requirements.

## 6. Registration and admission APIs (E1-D.2a/b)

Use the persistent local preview only after focused Docker acceptance; rebuild with `./start-dev.sh --build` and keep the existing volume. Run `./test.sh test:relay-registration-http` for the isolated owned registration lifecycle; do not copy live cookies or challenges into terminal logs. E1-D.3a connects My Relays to the Operator API. Registration expiry is effective at 600 seconds even if cleanup is delayed. A lost create response cannot be retried to recover a challenge; list, cancel and explicitly recreate only within quotas when the UI is available. 409 admission_closed/replay/duplicate: do not auto-retry; 410 expired: create a fresh registration if allowed; 429/503: respect Retry-After. The Admin policy API was Docker accepted in E1-D.2b; run `./test.sh test:admin-admission-http`. Use isolated fixture credentials, never edit live tables to simulate policy changes. No supported preview Admin credential workflow or admission UI yet. Mode changes do not approve or activate a Relay. Restore hold also covers stale registration challenge/state; no public enrollment until reconciliation is implemented.

Admin admission API uses the same canonical ingress and feature gate as the Portal but separate Admin authentication, exact mutation Origin, `X-Admin-Request: 1`, CSRF and allowlisted reason codes. A 409 revision conflict requires rereading policy and explicit reconsideration; do not auto-retry. See [registration contract](../../../docs/contracts/RELAY_REGISTRATION_CONTRACT.md) in the project repository (not included in every standalone package). Production remains disabled; review legacy Admin cookie Secure, login protection and same-origin isolation before rollout.

## 7. Manual registration UI acceptance (E1-D.3a)

1. After Docker headless and both Chromium groups pass, run `./start-dev.sh --build`; verify `/healthz` at `http://127.0.0.1:18090/healthz`. Keep the existing preview volume; never reset or use the production DB. Sign in with an existing test Operator Account.
2. Open My Relays. Check real empty/list states, policy notice, Refresh, and responsive layout at desktop and narrow viewport. Register a Relay: domain HTTPS with a hostname you control (reserved example names are rejected), public IP HTTPS, and public IP HTTP. Check default 443/443/80 and custom port; IP profiles must not ask for a hostname or browser IP. Cancel earlier test registrations if quota is full. No endpoint connection or verification occurs.
3. On success inspect one-time challenge screen, copy or select manually if desired, acknowledge loss and return. Do not share screenshots, clipboard contents, credentials or challenges. Confirm list and detail never show the challenge and reload cannot retrieve it. Only `Pending authorization`, `Cancelled`, `Expired` are supported; no membership.
4. Open details; choose Cancel registration, then Keep registration to dismiss without mutation. Repeat and confirm; refresh to verify Cancelled. Rebuild/restart using lifecycle scripts if checking persistence; confirm account and retained registrations remain (expiry and retention still apply).
5. For expiry, leave a test registration pending for ten minutes, refresh and expect Expired; countdown is estimated using browser clock. Verify no cancel button is usable for terminal state. Actual background cleanup timing and digest invalidation independent of a list read are reserved for E1-D.4 acceptance.
6. Automated isolated browser test covers three policy modes, stale form after closure, pending quota, pagination, simulated lost create response and owner isolation. Do not alter live tables or attempt to extract the unknown preview Admin password to simulate these. Manual Admin policy UI and supported local Admin credential workflow are E1-D.3b. Record what was actually tested; remaining cases stay pending.
