"use client";

import dynamic from "next/dynamic";
import type { Showcase } from "./four-views/data";

import { SenaWorkspaceShellStage } from "./workspace/workspace-shell-stage";

/**
 * Stage 2 of the two-stage workspace load (ADR-0011, T7).
 *
 * This module is the outer stage: it owns the dynamic import of the analysis
 * workspace — the component that runs `useSenaFusionWorkspaceMainShellProps` and
 * therefore reaches `analysis-runtime` → `lib/sena/model` → sna.js/jena-js/SVD —
 * and renders the chrome-only stage-1 shell until that import resolves.
 *
 * The split keeps the workspace hook unconditional. The static page passes
 * the synthetic preview as serializable data, keeping the example out of
 * the client JavaScript bundle and the editable workspace model.
 *
 * `SenaWorkspaceShellStage` is imported statically on purpose: as the fallback of
 * an `ssr: false` dynamic it is prerendered into the route HTML, so the chrome is
 * painted from the first response instead of waiting on a second JS round trip.
 * That is only safe because the shell reaches nothing in the analysis graph — see
 * the rule at the top of workspace-shell-stage.tsx.
 */
const SenaFusionWorkspaceClient = dynamic(
  () => import("./SenaFusionWorkspace").then((module) => module.SenaFusionWorkspace),
  {
    ssr: false,
    loading: () => <SenaWorkspaceShellStage />
  }
);

export function SenaFusionWorkspaceLoader({ showcase }: { showcase: Showcase }) {
  return <SenaFusionWorkspaceClient showcase={showcase} />;
}
