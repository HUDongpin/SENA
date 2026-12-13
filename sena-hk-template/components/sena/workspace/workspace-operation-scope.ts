import { useEffect, useState } from "react";

export type WorkspaceOperationScope = ReturnType<typeof createWorkspaceOperationScope>;

// CSV additions share a generation so concurrent reads can append safely. A
// replacement or account/team change makes every older completion obsolete.
export function createWorkspaceOperationScope() {
  let generation = 0;
  let revision = 0;
  let pending = 0;
  let scope = "";
  let mode: "replace" | "append" = "replace";
  const capture = () => {
    const started = revision;
    return () => started === revision;
  };
  return {
    capture,
    acquireBusy(setBusy: (busy: boolean) => void) {
      if (pending++ === 0) setBusy(true);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (--pending === 0) setBusy(false);
      };
    },
    begin(nextMode: "replace" | "append" = "replace") {
      revision += 1;
      if (nextMode === "replace" || mode !== nextMode) generation += 1;
      mode = nextMode;
      const started = generation;
      return () => started === generation;
    },
    invalidate() { generation += 1; revision += 1; mode = "replace"; },
    setScope(nextScope: string) {
      if (scope !== nextScope) { scope = nextScope; generation += 1; revision += 1; mode = "replace"; }
    }
  };
}

export function useWorkspaceOperationScope(shared?: WorkspaceOperationScope) {
  const [local] = useState(createWorkspaceOperationScope);
  const operations = shared ?? local;
  useEffect(() => () => operations.invalidate(), [operations]);
  return operations;
}
