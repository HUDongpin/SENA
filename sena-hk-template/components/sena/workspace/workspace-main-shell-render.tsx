import type { Showcase } from "../four-views/data";
import { WorkspaceViews } from "../four-views/WorkspaceViews";
import { WorkspaceMainShellSection } from "./workspace-main-shell-section";
import type { WorkspaceMainShellPropGroup } from "./workspace-main-shell-prop-group";

export type WorkspaceMainShellRenderProps = WorkspaceMainShellPropGroup & { showcase: Showcase };

export function renderWorkspaceMainShell({ showcase, ...props }: WorkspaceMainShellRenderProps) {
  return (
    <WorkspaceViews workspace={props} showcase={showcase}>
      <WorkspaceMainShellSection {...props} />
    </WorkspaceViews>
  );
}
