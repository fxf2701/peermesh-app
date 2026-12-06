# PeerMesh Web Design Contract

Version 1.0 — accepted Operator Portal visual foundation, 2026-12-05.
Reference: owner-supplied official PeerMesh website Terms of Use screenshot; not a copy of the website's source CSS. Current implementation: `server/registry/src/public/operator/portal.css`. See [Portal guide](../../server/registry/docs/registry_operator_portal.md).

## Scope and adoption

Preserve accepted Portal layout and account flows. Native HTML/CSS/JS, local system font, no external fonts/assets/CDN/tracking. Official Terms page is visual reference; Operator Portal adopted this foundation and passed owner visual review. The E1-D.3b Admin admission page adopts the same stylesheet and passed owner visual review and final E1-D.4 manual responsive acceptance on 2026-12-06; other Registry Admin pages and Relay Admin remain outside this adoption. Use the same visual tokens when their full alignment is scheduled. Do not redesign unrelated Admin workflows. No shared package or external runtime dependency is introduced; future shared stylesheet packaging must preserve standalone deployments. Existing project website is not modified.

## Semantic tokens

| Token (`--pm-` prefix) | Value | Role |
|---|---|---|
| navy | `#06112f` | Navigation, dark accents |
| heading | `#020618` | Headings |
| text | `#314158` | Body |
| muted | `#52647e` | Secondary text |
| accent | `#35c4e8` | Primary buttons |
| accent-ink | `#007595` | Links, section labels |
| accent-hover | `#6bd6f0` | Primary hover |
| on-accent | `#06112f` | Primary button text |
| page | `#ffffff` | Page/card |
| surface | `#f8fafc` | Light slate surface |
| border | `#e2e8f0` | Card/divider |
| control-border | `#8595a8` | Form outlines |
| notice-bg / notice-border | `#f4feff` / `#a2f4fd` | Informational notice |
| error-bg / error-ink / error-border | `#fff1f1` / `#8d2727` / `#efb6b6` | Error state |
| radius-control / radius-card / radius-notice | `12px` / `16px` / `24px` | Rounded components |
| shadow-card | `0 1px 2px rgb(6 17 47 / 8%)` | Subtle depth |
| focus | `#007595` (cyan in header) | Visible keyboard focus |
| font | `system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif` | Local type stack |

## Implemented components

- Light theme; body line-height 1.65. Headings weight 750, line-height 1.2; H1 clamp(1.9rem, 4.2vw, 3.2rem), H2 1.5rem, H3 1.2rem. Eyebrows uppercase, .75rem, .18em spacing. Monospace limited to recovery codes/technical values as appropriate.
- Navy header with light brand/navigation, wrapping links, dark-text cyan primary buttons, outlined secondary buttons, visibly disabled controls. Cards white with light border and subtle shadow, 24px padding; notices cyan-tinted. Form labels and full-width inputs with consistent control radius and visible focus. Error text on red-tinted notice. Footer light slate.
- Layout max-width 1120px, Portal 920px, centered single card max 600px; grid wraps cards; at <=660px hero single column, decorative network illustration hidden, tighter spacing and full-width action links. Preserve readable line length and avoid horizontal overflow.
- E1-D.3a registration lists/details and E1-D.3b admission cards reuse surface, typography, borders and focus tokens. General-purpose tables, verified Relay lists and full Admin alignment remain future work. Keep status wording explicit; never rely solely on color.

## Behavior and accessibility

Use semantic headings, labels and real links/buttons; retain focus-visible states, meaningful error text, server-side validation and security boundaries. Keep account actions and recovery-code acknowledgement intact. Do not expose sensitive values in UI screenshots, logs or external resources. No fake Relay records or misleading active enrollment claims. Maintain research/experimental notice. Color contrast and responsive checks are part of review; owner visual acceptance and Chromium layout checks are not a full WCAG audit. Future components require keyboard, contrast, narrow viewport and manual visual review as well as regression testing.

## Change control

CSS is source of implemented token values; this contract records accepted intent. Review changes to tokens with owner, update both CSS and contract, verify `./test.sh --all`, `./test.sh --operator-browser` and manual preview as applicable. Document Admin adoption separately; do not claim it is complete until accepted.
