"use client";

import type { Showcase } from "./four-views/data";
import { renderWorkspaceMainShell } from "./workspace/workspace-main-shell-render";
import { useSenaFusionWorkspaceMainShellProps } from "./workspace/use-sena-fusion-workspace-main-shell-props";

export function SenaFusionWorkspace({ showcase }: { showcase: Showcase }) {
  const workspaceMainShellSectionProps = { ...useSenaFusionWorkspaceMainShellProps(), showcase };
  return renderWorkspaceMainShell(workspaceMainShellSectionProps);
}
