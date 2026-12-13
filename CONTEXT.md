# SENA Context

## Current Workspace (2026-10-02)

The user copied the project from `/Volumes/Starship/SENA` to the external drive `Mars` and designated `/Volumes/Mars/SENA` for future work. The application directory is `/Volumes/Mars/SENA/sena-hk-template`. Codex verified that the current chat and the saved `SENA` project use the Mars root, that project files are readable, and that Git resolves to `/Volumes/Mars/SENA/.git`. Older saved `sena-hk-template` project entries still reference Starship; use the Mars `SENA` entry for continued work. This access check did not compare every copied file or run an application build.

## External worker callback proof (2026-10-28)

The worker readiness implementation now uses a bounded signed HTTP challenge, distinct process runtime identity, dedicated authenticated callback, and atomic Postgres nonce consumption. Proof records use a separate table and do not alter heavy-job source custody. Current-deployment receipt evidence is loaded once per composed request and revalidated for configuration/credential drift and expiry. Legacy worker environment tuples cannot grant readiness; current worker contract artifacts are archive-only to avoid a rebinding/redeployment loop. See `docs/runbooks/server-job-worker-proof.md` for the configuration and evidence boundary. This describes the implementation; it does not claim production release acceptance.

## Purpose

SENA is a research-pilot workbench for evidence-traceable fusion of social network analysis and epistemic network analysis. The current delivery target is local pilot readiness and reviewer handoff, not a claim that the system is already a staffed production SaaS.

The release workflow distinguishes an isolated self-managed Vercel preview rehearsal from production acceptance. Preview operational checks may defer only the `www.sena.hk` preflight receipt; the original strict production path and manifest remain unresolved and exported. Preview closeout cannot authorize a production-ready claim. The deployment, observation, evidence-binding, and rollback sequence is maintained in `docs/runbooks/www-sena-hk-redeploy-gates.md`; passing local tests does not establish completion of that live sequence.

## Ubiquitous Language

- SENA: Social Epistemic Network Analysis, the project-level method and workbench.
- S: the person-person social layer.
- W: the code-code epistemic layer, preserving ENA-style concept co-occurrence semantics.
- B / B_PC: the person-to-code bridge layer; `B` is the compatibility alias retained in existing artifacts.
- B_CP: the code-to-person bridge layer. It is independently estimated from declared target-person evidence when available and otherwise falls back to `B_PC` transpose.
- G: the person-code-pair contribution layer used to explain who contributed to concept-pair evidence.
- A_fusion: the normalized typed supra-adjacency `[alpha*S gamma*B_PC; gamma*B_CP beta*W]`. Independent `B_CP` evidence makes it directed even when `S` and `W` are symmetric.
- Directed bridge contract: `docs/adr/0005-directed-bridge-contract.md`, which fixes the evidence trigger, transpose fallback, dimensions, and direction guardrails.
- Multi-value delimiter contract: `docs/adr/0007-person-id-multivalue-delimiter-contract.md`. Multi-value contract cells (`codes`, `target_person_ids`) separate values with `|` only; a cell with no `|` is one value, verbatim, so comma-bearing ids like `"Wong, Ka Yee"` round-trip. JSON-contract arrays are the canonical escape. Ids must not contain `|`; `,`/`;` inside an id are tolerated with a cleaning-manifest warning.
- Actor typing contract: `docs/adr/0006-forum-reply-bridge-evidence-and-actor-typing.md` D2 (Track C-P0). The roster's optional `actor_type` marks a row `human` (default when absent) or `ai_agent`; `target_actor_ids` is an import alias of `target_person_ids`. Typing is additive roster semantics only — no matrix behavior reads it, an AI row raises a cleaning-manifest disclosure, and no Human–AI research claim follows from putting AI in `people`.
- AI-run provenance contract: `docs/adr/0013-ai-agent-runs-provenance.md` (Track C-P0). Optional additive `ai_agent_runs` records provider / model_family / model_snapshot / deployment_id / api_version / agent_config_version / system_prompt_hash / sampling params / started_at / ended_at, with explicit `unknown` or `not_exposed` when a field is unavailable. Absence must not break five-table v1 import. Missing run provenance is not optional when AI actors are present in research claims. The event ledger (C-P1) remains a future ADR.
- Runtime bundle: the schema-versioned handoff artifact that carries runtime provenance, matrices, reports, audits, temporal traces, and evidence.
- Review packet: the reviewer-facing package that embeds the runtime bundle plus report, visual grammar, readiness gates, and export manifest.
- Temporal Fusion Arc: the preferred temporal trace story view, organized as Plan -> Teach -> Reflect.
- Layered Fusion Plot opens at `/workspace/sena`. Fusion, SNA layer, ENA layer and Between layers share raw S/W/B_PC weights and full-conversation display scales. Scope changes refit jENA while retaining the full social layout and band order. The initial teacher example is computed from the five simulated tables in `public/sena-examples/sena-showcase-contract.json` using the same numerical profile as a fresh upload. Its stage-level S, W and B counts were calibrated to the November 2026 handoff. The original rows remain unavailable. The selector keeps the precomputed manual snapshot separate. The human–AI example and imported projects also use the analysis runtime.
- Analysis studio (`/workspace/sena#studio`) retains the editable project, original plots, Temporal Fusion Arc, evidence, review and export tools. The Four views link displays that project. Switching to an example does not replace the project.
- A1 Inner Solid Mesh: the Analysis studio diagnostic Fusion Canvas grammar: S as thick blue outer-orbit social arcs, W as solid purple concept links, B as translucent cyan bridge ribbons, and G as low-emphasis pink contribution arcs.
- Enterprise runtime: the local auth/team/project/import/reliability/validation/governance readiness loop used to harden institutional handoff behavior.

## Runtime Boundaries

- Coding workflow: the homepage's **Coded Data & Reliability Review** describes importing an externally prepared codebook/coded segments and uploading coder annotations for agreement metrics and an exportable disagreement list. The workspace does not provide codebook authoring, manual discourse coding, or AI coding suggestions.
- The app runs `jena-js` as an exactly pinned published npm package (`"jena-js": "0.6.2"`); it does not directly run the official R `rENA` package in the browser. The former `vendor/jena-js` copy was deleted in the 2026-07-12 registry migration.
- The app runs `sna.js` as an exactly pinned published npm package (`"sna.js": "npm:@peterhudongpin/sna.js@0.4.0"`, an npm alias that keeps `from "sna.js"` imports working); it does not directly run the official R `sna` package in the browser. The former `vendor/sna-js` copy was deleted in the same migration.
- The default enterprise persistence store is `.sena-enterprise/enterprise-db.json`. This file-backed store is a local readiness adapter, not production managed infrastructure.
- Managed database, identity provider, object storage, pub/sub, SIEM, backup, email, alerting, and staffed operations remain platform-owner decisions until accepted through native-ready evidence.
- Self-managed closeout evidence is generated with `npm run sena:self-managed:workflow`, `npm run sena:post-cutover:observe -- --watch --attest`, and `npm run sena:go-live:check`; a fresh go-live check supersedes any older closeout note, and the flow never reclassifies the default file-backed adapter as institution-managed SaaS infrastructure.
- The 2026-06-27 `npm run sena:pilot:verify` release handoff gate passed after the blocking local SENA server on port 3005 was stopped.
- The 2026-06-27T16:59:26Z self-managed go-live check exited `ready` after `npm run sena:self-managed:workflow` refreshed backup/release evidence and `npm run sena:post-cutover:observe -- --watch --attest` completed the real 60-minute post-cutover observation. This proves the configured self-managed enterprise closeout gate, not institution-owned SaaS cutover.

## Numerical validation and simulation (2026-12-12)

- [Four Views validation](docs/validation/four-views/README.md) covers the seeded teacher example, independent R checks and controlled simulations. The strict R checks passed all 2,702,929 numerical cells for 318 cases across two profiles on the reference installation. The original all-output flag also counts stochastic igraph partitions (860/1,088 exact), so it remains false. Keep the claims exploratory.
- New SENA projections use unpenalized least-squares node positions and corresponding centroids and fit diagnostics. The original jENA positions remain in `jenaRidgeNodePositions`. Older snapshots replay their exact ridge fit. Shared SVD projections carry the source nodes and variance subspace, and report `retainedVariance` separately from full and displayed shares. Near-null space parity depends on the reference LAPACK arithmetic. Default Four Views scopes still fit independently.
- Reliability gates keep the canonical nominal alpha. `senaIrrNominalAlpha` provides the irr 0.85 complete-rating convention separately for comparison.
- New group comparisons mark their permutation tie rule. New report validation records the typed edge and unit/stanza conventions. Historical snapshots and unmarked comparisons replay their own exact conventions. The snapshot replay estimate charges the optimized resampling and scaling work, retaining the 50 million unit ceiling and the original cumulative publication budget.

## Code Ownership Lanes

- Fusion math and runtime: `sena-hk-template/lib/sena/model.ts`, `fusion-math.ts`, `temporal-runtime.ts`, runtime consistency, and visual encoding.
- Workspace UI and visual grammar: `sena-hk-template/components/sena/SenaFusionWorkspace.tsx`, `components/sena/four-views/*` and `components/sena/workspace/*`.
- Enterprise platform: `sena-hk-template/lib/sena/enterprise.ts`, `lib/sena/enterprise/*`, auth/project/team/provisioning/routes, and enterprise tests.
- Evidence exports: report, snapshot, runtime bundle, review packet, publication export, production page contract, and pilot-readiness artifacts.
- Contract registry: `sena-hk-template/lib/sena/schema-registry.ts` is the source of named v1 schema identifiers.

## Guardrails

- Do not silently change S, W, B/B_PC, B_CP, G, A_fusion, bridge-direction fallback, normalization, temporal window semantics, or visual direction.
- Keep v1 schemaVersion strings, artifact file names, API response shapes, and export formats stable unless an explicit migration is planned.
- Keep claims exploratory-only unless method, data governance, runtime consistency, coding reliability, validation, and human review gates pass.
- Preserve `data-testid="sena-fusion-canvas"` and `data-testid="temporal-fusion-arc"` for production page and browser smoke contracts.
- Prefer adding new enterprise route imports from domain modules under `lib/sena/enterprise/*`; keep `lib/sena/enterprise.ts` as a compatibility facade while the migration is staged.
- Team-state reads preserve invitation authority, notification recipient visibility, and manager-scoped audit access on both enterprise state adapters.
- Remote SSO binds existing provider/subject identities first; new account links and invitation redemption require a verified email claim.
- Analysis window and code-pair IDs distinguish ambiguous delimiter tuples without changing unambiguous IDs. Stage windows use observed turn bounds; snapshot restores can retain the exact reconstructed historical stage presentation. jENA evidence skips code IDs that overwrite metadata or alias generated connection columns.
- When the worktree is broadly dirty, follow `docs/review-slices/2026-06-21-dirty-worktree-review-slices.md` and review one slice at a time before starting new implementation.
