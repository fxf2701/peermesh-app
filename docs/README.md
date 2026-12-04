# PeerMesh Documentation

Use this index to find product information, development guidance, technical specifications, and validation material.

## Start Here\n\n- [Contribution guide](../CONTRIBUTING.md): issue reports, pull requests, and verification expectations.\n- [Security reporting policy](../SECURITY.md): handling suspected vulnerabilities without public exploit details.\n- [License and attribution review](legal/LICENSE_AND_ATTRIBUTION_REVIEW.md): unresolved metadata and third-party publication checks.

- [Project overview](specs/Project_Overview_Technical_Spec.md): scope, architecture, and implementation phases.
- [Architecture diagram](specs/Architecture_Diagram.md) and [network model](specs/NETWORK_MODEL.md): how local mesh and optional relay services fit together.
- [Build and local verification](development/BUILD.md): verified Android build path and explicit iOS skeleton status.
- [Known research and verification limitations](research/KNOWN_LIMITATIONS.md): current test evidence, runtime gaps, and research-only use.
- [Known security limitations](security/KNOWN_SECURITY_LIMITATIONS.md): documented security boundaries and risks.
- [Engineering principles](development/Engineering_Constitution.md) and [project bootstrap guide](development/project_bootstrap_guide_vi.md): development conventions and workflow.
- [Security overview](SECURITY.md), [disclaimer](DISCLAIMER.md), and [code of conduct](code_of_conduct.md): shared project guidance.

## Documentation by Area

| Directory | Contents |
| --- | --- |
| [legal](legal/) | Pre-publication license metadata and attribution review. |\n| [research](research/) | Current research limitations and verification boundaries. |
| [security](security/) | Implementation-specific security limitations and disclosures. |
| [specs](specs/) | System architecture, event contracts, feature blueprints, transport requirements, and phase specifications. |
| [development](development/) | Build instructions, engineering principles, and project setup guidance. |
| [mobile](mobile/) | Mobile development guides, BLE flows, nearby-room user flow, key storage, and crash logging. |
| [design](design/) | UI styles, wireframes, and feature disclosure and consent UX. |
| [server](server/) | Relay and registry protocols, deployment models, operator guides, and admin UI specifications. |
| [server/notes](server/notes/) | Server development notes, design considerations, and phase-specific limitations. |
| [moderation](moderation/) | Moderation product rules and implementation specifications. |
| [tests](tests/) | Test scenarios, verification matrices, and manual checklists. |
| [milestones](milestones/) | Phase task lists, implementation milestones, and progress records. |
| [backlogs](backlogs/) | Planned improvements and work that remains to be implemented. |
| [reviews](reviews/) | Technical reviews, audits, and runtime flow investigations. |
| [diagnostics](diagnostics/) | Diagnostic queries, state analysis, and investigation evidence. |
| [problems](problems/) | Known behavior gaps and issue analyses. |
| [tech_notes](tech_notes/) | Implementation notes and ongoing technical observations. |
| [debug](debug/) | Debugging tools and reporting workflows. |
| [map_refactor](map_refactor/) | Map refactor checklists, manual tests, and handoff records. |
| [group_invitations](group_invitations/) | Group invitation review material; see also the [Android invitation documentation](../android/docs/group_invitations/README.md). |
| [assets](assets/) | Branding guidance and visual assets. |
| [public](public/) | About-screen content, user guides, and policies intended for publication. |
| private (not included) | Internal product planning, risk analyses, release preparation, and development-environment notes. Not included in the public source distribution. |
| private/beta (not included) | Beta program specifications, feedback, and release checklists. Not included in the public source distribution. |

## Common Entry Points

- Nearby Rooms: [blueprint](specs/NEARBY_ROOM_BLUEPRINT.md) and [user flow](mobile/nearby_room_user_flow.vi.md).
- BLE transport: [English overview](mobile/BLE_MESH_OVERVIEW.md), [Vietnamese overview](mobile/BLE_MESH_OVERVIEW.vi.md), and [DTN implementation blueprint](specs/DTN_IMPLEMENTATION_BLUEPRINT.md).
- Relay operation: [production installation and basic operations](../server/relay/docs/relay_production_guide.md) (canonical procedure), [node operator guide](server/NODE_OPERATOR_GUIDE.md), [deployment models](server/RELAY_DEPLOYMENT_MODELS.md), and [deployment acceptance tests](tests/relay_deployment.md).
- Moderation: [product model](moderation/peermesh-play-moderation-model.md) and [Android implementation](moderation/peermesh-android-moderation-implementation-spec.md).
- UI work: [implementation design reference](design/peermesh-ui-design-spec.md) and [branding guide](assets/peer_mesh_design_system_branding_guide.md).

**Interpretation:** A design requirement, completed milestone, or historical note is not proof of implemented behavior or a security guarantee. Cross-check the current source and the known-limitations documents. Some `private/` links may not be present in a public source distribution.
