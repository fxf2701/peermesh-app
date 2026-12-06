# Registry Public Landing & Operator Portal (E1-C / E1-D.3a)

The default-off E1-B feature gate also controls the portal. With
`REGISTRY_OPERATOR_API_ENABLED=0`, `/` keeps the legacy `/admin` redirect,
Operator pages/assets return 404, and existing Registry Admin remains available.
When enabled in isolated development, `/` serves the new landing. Protected
pages (`/operator`, `/operator/relays`, `/operator/account`) require a valid
operator session at the server; anonymous pages redirect active sessions to the
portal. Browser GET navigation does not require an Origin header; the E1-B API
still requires its original ingress, Origin and CSRF checks. No relay registration,
verification, bundle issuance or real relay list was implemented in E1-C. E1-D.3a now provides accepted UI for real temporary registration records only; verified Relay listings and activation remain unavailable.

The portal uses static HTML, CSS and vanilla JavaScript; no third-party assets,
tracking or frontend libraries. It follows the E1-B API contract, uses HttpOnly
session cookies, keeps CSRF in memory, and renders usernames/codes with textContent.
Recovery codes are displayed once after registration or rotation, downloadable
as a sensitive plaintext file only on explicit user action. The user must
acknowledge secure storage before continuing. Leaving or reloading may lose the
codes permanently; the UI warns before leaving and clears the view on pagehide.
No localStorage/sessionStorage is used. A lost response to registration or rotation
may mean the operation committed; do not automatically retry. Password changes
and recovery revoke old sessions. Account operations require JavaScript; forms
are hidden until initialized, and use POST (never credential query strings).
The landing and portal are English-only for now.
New passwords (registration, change and recovery) require 8–128 Unicode code
points and at most 512 UTF-8 bytes, matching the backend. Longer unique
passphrases are recommended. Existing passwords and sessions are unaffected.

## Docker-only acceptance

From `server/registry`:

```
./test.sh test:operator-portal
./test.sh --all
./test.sh --operator-browser
```

The headless suite covers routing, disabled behavior, security headers, static
allowlist, and server-side session guards. `--all` runs 26 headless suites at E1-D.3a;
`--operator-browser` builds a separate test-only image with Debian Chromium and
runs the browser account and registration journeys against temporary loopback Registry instances inside
an ephemeral container. It uses Node's built-in WebSocket CDP client, no npm
browser package. Browser tests are intentionally not part of `--all` so headless
regression does not require Chromium. The browser command uses `--no-sandbox`
only for disposable isolated test data, no external network, no mounts, no
published ports, read-only root, non-root UID, dropped caps and no-new-privileges.
Never use this browser image or flags for production or general browsing.
Final E1-C owner acceptance passed 23 headless suites, one Chromium suite and manual style/account review, including the intended My Relays placeholder. No actual Relay records were verified in E1-C. Actual HTTPS proxy/certificate/cookie behavior, production capacity, full accessibility audit and integrated release checks remain outstanding. See [Portal runbook](registry_operator_portal_runbook.md) for the manual preview and account operations.
Do not enable the feature publicly until the integrated release gate.

## Visual foundation — official website Terms of Use

The Portal uses the official website Terms of Use screenshot as its visual
reference (December 5, 2026). The `--pm-*` semantic tokens in `portal.css`
define the reusable light-theme foundation: navy navigation, cyan accents,
slate text and surfaces, light borders, rounded controls/cards and subtle
shadows. The primary cyan button uses dark text for contrast; focus states
remain visible. The font is a local system stack, not a downloaded webfont.
No logo asset or external stylesheet is added by this change.

The E1-C style patch kept the existing Portal layout and account flows. E1-D.3a adds registration views using these tokens; E1-D.3b adds the separate Admin admission page with shared tokens; other Registry Admin pages and Relay Admin remain intentionally unchanged. Use the
same semantic token names as the starting point for their future alignment,
then extract a shared stylesheet when its packaging scope is agreed.

Project-level PeerMesh Web Design Contract records the accepted tokens and future Admin alignment scope.

## Temporary Relay registrations (E1-D.3a accepted)

Open My Relays, refresh the owned list, choose Register a Relay, declare an endpoint profile and public port (hostname only for domain HTTPS). Creation returns a one-time challenge; acknowledge the loss warning before returning to the list. Copy only explicitly, or use the manual selection fallback. The UI clears the challenge on continue/pagehide and never stores it in URLs or browser storage. Detail and confirmed cancellation use the existing authenticated registration API. Pagination and Refresh fetch authoritative records; countdowns are estimates, not lifecycle decisions. Closed admission disables creation; the server also enforces policy, including changes after the form is opened. On an uncertain creation result, check the list before a new submission. No endpoint authorization/verification, trust assignment, activation or membership is available. E1-D.3a passed 26 headless suites, two Chromium groups and 15 manual checks; follow the Portal runbook for operation.

E1-D.4 final Development acceptance (2026-12-06): 27/27 headless suites, 3/3 Chromium groups and 10/10 integrated checks passed, including account/registration and policy persistence and responsive layout. See Portal runbook §9. Public enrollment remains disabled pending the remaining release gates.
