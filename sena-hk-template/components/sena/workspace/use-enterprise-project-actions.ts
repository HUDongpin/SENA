"use client";

import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef } from "react";
import type { SenaProjectSnapshot } from "@/lib/sena/types";
import { SenaWorkspaceApiError } from "./api-client";
import { useWorkspaceOperationScope, type WorkspaceOperationScope } from "./workspace-operation-scope";
import {
  openEnterpriseProjectAction,
  restoreEnterpriseProjectRevisionAction,
  runEnterpriseAnalysisAction,
  saveEnterpriseProjectAction
} from "./enterprise-actions";
import type {
  EnterpriseAnalysisRun,
  EnterpriseCollaborationState,
  EnterpriseProjectSummary
} from "./enterprise-contracts";

type StateSetter<T> = Dispatch<SetStateAction<T>>;

export type EnterpriseProjectActionsOptions = {
  operationScope?: WorkspaceOperationScope;
  enterpriseUserId?: string;
  enterpriseUserPresent: boolean;
  activeEnterpriseTeamId: string;
  activeEnterpriseTeamName: string;
  activeEnterpriseProjectId: string;
  reportTitle: string;
  modelSummary: { people: number; concepts: number };
  enterpriseProjects: EnterpriseProjectSummary[];
  enterpriseCollaboration: EnterpriseCollaborationState | null;
  enterpriseJsonHeaders: () => Promise<Record<string, string>>;
  buildCurrentProjectSnapshot: () => SenaProjectSnapshot;
  restoreProjectSnapshot: (snapshot: SenaProjectSnapshot, fileName: string, isCurrent?: () => boolean) => void | Promise<void>;
  refreshEnterpriseState: () => Promise<void>;
  refreshEnterpriseCollaboration: (projectId?: string) => Promise<void>;
  touchEnterprisePresence: (projectId?: string, options?: { quiet?: boolean }) => Promise<void>;
  setEnterpriseBusy: StateSetter<boolean>;
  setEnterpriseMessage: StateSetter<string>;
  setActiveEnterpriseProjectId: StateSetter<string>;
  setEnterpriseAnalysisRuns: StateSetter<EnterpriseAnalysisRun[]>;
};

export function useEnterpriseProjectActions({
  operationScope,
  enterpriseUserId,
  enterpriseUserPresent,
  activeEnterpriseTeamId,
  activeEnterpriseTeamName,
  activeEnterpriseProjectId,
  reportTitle,
  modelSummary,
  enterpriseProjects,
  enterpriseCollaboration,
  enterpriseJsonHeaders,
  buildCurrentProjectSnapshot,
  restoreProjectSnapshot,
  refreshEnterpriseState,
  refreshEnterpriseCollaboration,
  touchEnterprisePresence,
  setEnterpriseBusy,
  setEnterpriseMessage,
  setActiveEnterpriseProjectId,
  setEnterpriseAnalysisRuns
}: EnterpriseProjectActionsOptions) {
  const operations = useWorkspaceOperationScope(operationScope);
  const currentScope = JSON.stringify([enterpriseUserId ?? enterpriseUserPresent, activeEnterpriseTeamId]);
  const scope = useRef(currentScope);
  useEffect(() => { scope.current = currentScope; }, [currentScope]);
  const captureScope = useCallback(() => {
    const started = scope.current;
    const current = operations.capture();
    return () => current() && scope.current === started;
  }, [operations]);
  const guardedHeaders = useCallback((isCurrent: () => boolean) => async () => {
    const headers = await enterpriseJsonHeaders();
    if (!isCurrent()) throw new Error("Workspace selection changed before the request was sent.");
    return headers;
  }, [enterpriseJsonHeaders]);
  const saveEnterpriseProject = useCallback(async () => {
    if (!enterpriseUserPresent || !activeEnterpriseTeamId) {
      setEnterpriseMessage("Sign in before saving server-side SENA projects.");
      return;
    }
    const isCurrent = captureScope();
    const releaseBusy = operations.acquireBusy(setEnterpriseBusy);
    try {
      const snapshot = buildCurrentProjectSnapshot();
      const activeProjectSummary = enterpriseProjects.find((project) => project.id === activeEnterpriseProjectId);
      const expectedVersion = activeEnterpriseProjectId
        ? enterpriseCollaboration?.project.id === activeEnterpriseProjectId
          ? enterpriseCollaboration.project.currentVersion
          : activeProjectSummary?.currentVersion
        : undefined;
      const payload = await saveEnterpriseProjectAction(
        {
          teamId: activeEnterpriseTeamId,
          title: reportTitle,
          description: `Saved from /workspace/sena with ${modelSummary.people} people and ${modelSummary.concepts} codes.`,
          projectId: activeEnterpriseProjectId || undefined,
          expectedVersion,
          snapshot
        },
        { jsonHeaders: guardedHeaders(isCurrent) }
      );
      if (!isCurrent()) return;
      setActiveEnterpriseProjectId(payload.project.id);
      setEnterpriseMessage(`${payload.project.title} saved to ${activeEnterpriseTeamName || "SENA team"} at version ${payload.project.currentVersion}.`);
      await refreshEnterpriseState();
      if (!isCurrent()) return;
      await refreshEnterpriseCollaboration(payload.project.id);
      if (!isCurrent()) return;
      await touchEnterprisePresence(payload.project.id);
    } catch (error) {
      if (!isCurrent()) return;
      if (error instanceof SenaWorkspaceApiError && error.status === 409 && activeEnterpriseProjectId) {
        await refreshEnterpriseState();
        if (!isCurrent()) return;
        await refreshEnterpriseCollaboration(activeEnterpriseProjectId);
        if (!isCurrent()) return;
        setEnterpriseMessage(`${error.message || "Project version conflict."} Refresh the server project before saving again.`);
      } else {
        setEnterpriseMessage(error instanceof Error ? error.message : "Project save failed.");
      }
    } finally {
      releaseBusy();
    }
  }, [
    operations,
    captureScope,
    guardedHeaders,
    activeEnterpriseProjectId,
    activeEnterpriseTeamId,
    activeEnterpriseTeamName,
    buildCurrentProjectSnapshot,
    enterpriseCollaboration,
    enterpriseProjects,
    enterpriseUserPresent,
    modelSummary.concepts,
    modelSummary.people,
    refreshEnterpriseCollaboration,
    refreshEnterpriseState,
    reportTitle,
    setActiveEnterpriseProjectId,
    setEnterpriseBusy,
    setEnterpriseMessage,
    touchEnterprisePresence
  ]);

  const runEnterpriseAnalysis = useCallback(async () => {
    if (!enterpriseUserPresent || !activeEnterpriseTeamId) {
      setEnterpriseMessage("Sign in before running server-side SENA analysis.");
      return;
    }
    const isCurrent = captureScope();
    const releaseBusy = operations.acquireBusy(setEnterpriseBusy);
    try {
      const payload = await runEnterpriseAnalysisAction(
        {
          teamId: activeEnterpriseTeamId,
          projectId: activeEnterpriseProjectId || undefined,
          snapshot: activeEnterpriseProjectId ? undefined : buildCurrentProjectSnapshot(),
          title: reportTitle,
          includeRuntimeBundle: true,
          persist: false
        },
        { jsonHeaders: guardedHeaders(isCurrent) }
      );
      if (!isCurrent()) return;
      const enterpriseAnalysisRun = payload.enterpriseAnalysisRun;
      if (enterpriseAnalysisRun) {
        setEnterpriseAnalysisRuns((runs) => [
          enterpriseAnalysisRun,
          ...runs.filter((run) => run.id !== enterpriseAnalysisRun.id)
        ]);
      }
      setEnterpriseMessage(`Server analysis ${payload.enterpriseAnalysisRun?.id ?? "run"} recorded: ${payload.summary.people} people, ${payload.summary.concepts} codes, ${payload.summary.claimUse}.`);
      await refreshEnterpriseState();
      if (!isCurrent()) return;
    } catch (error) {
      if (!isCurrent()) return;
      setEnterpriseMessage(error instanceof Error ? error.message : "Server-side SENA analysis failed.");
    } finally {
      releaseBusy();
    }
  }, [
    operations,
    captureScope,
    guardedHeaders,
    activeEnterpriseProjectId,
    activeEnterpriseTeamId,
    buildCurrentProjectSnapshot,
    enterpriseUserPresent,
    refreshEnterpriseState,
    reportTitle,
    setEnterpriseAnalysisRuns,
    setEnterpriseBusy,
    setEnterpriseMessage
  ]);

  const openEnterpriseProject = useCallback(async (projectId: string) => {
    operations.begin();
    if (!projectId) {
      setActiveEnterpriseProjectId("");
      await refreshEnterpriseCollaboration("");
      return;
    }
    const isCurrent = captureScope();
    const releaseBusy = operations.acquireBusy(setEnterpriseBusy);
    try {
      const payload = await openEnterpriseProjectAction({ projectId });
      if (!isCurrent()) return;
      await restoreProjectSnapshot(payload.project.snapshot, payload.project.title, isCurrent);
      if (!isCurrent()) return;
      setActiveEnterpriseProjectId(projectId);
      setEnterpriseMessage(`${payload.project.title} opened from server project storage.`);
      await refreshEnterpriseCollaboration(projectId);
      if (!isCurrent()) return;
      await touchEnterprisePresence(projectId);
    } catch (error) {
      if (!isCurrent()) return;
      setEnterpriseMessage(error instanceof Error ? error.message : "Could not open project.");
    } finally {
      releaseBusy();
    }
  }, [
    operations,
    captureScope,
    refreshEnterpriseCollaboration,
    restoreProjectSnapshot,
    setActiveEnterpriseProjectId,
    setEnterpriseBusy,
    setEnterpriseMessage,
    touchEnterprisePresence
  ]);

  const restoreEnterpriseProjectRevision = useCallback(async (revisionId: string) => {
    if (!activeEnterpriseProjectId || !enterpriseCollaboration) return;
    operations.begin();
    const isCurrent = captureScope();
    const releaseBusy = operations.acquireBusy(setEnterpriseBusy);
    try {
      const payload = await restoreEnterpriseProjectRevisionAction(
        {
          projectId: activeEnterpriseProjectId,
          revisionId,
          expectedVersion: enterpriseCollaboration.project.currentVersion
        },
        { jsonHeaders: guardedHeaders(isCurrent) }
      );
      if (!isCurrent()) return;
      await restoreProjectSnapshot(payload.project.snapshot, `${payload.project.title} v${payload.restoredFrom.version}`, isCurrent);
      if (!isCurrent()) return;
      setActiveEnterpriseProjectId(payload.project.id);
      setEnterpriseMessage(`${payload.project.title} restored from version ${payload.restoredFrom.version} into version ${payload.project.currentVersion}.`);
      await refreshEnterpriseState();
      if (!isCurrent()) return;
      await refreshEnterpriseCollaboration(payload.project.id);
      if (!isCurrent()) return;
      await touchEnterprisePresence(payload.project.id);
    } catch (error) {
      if (!isCurrent()) return;
      if (error instanceof SenaWorkspaceApiError && error.status === 409) {
        await refreshEnterpriseCollaboration(activeEnterpriseProjectId);
        if (!isCurrent()) return;
        setEnterpriseMessage(`${error.message || "Project revision restore conflict."} Refresh the project history before restoring again.`);
      } else {
        setEnterpriseMessage(error instanceof Error ? error.message : "Project revision restore failed.");
      }
    } finally {
      releaseBusy();
    }
  }, [
    operations,
    captureScope,
    guardedHeaders,
    activeEnterpriseProjectId,
    enterpriseCollaboration,
    refreshEnterpriseCollaboration,
    refreshEnterpriseState,
    restoreProjectSnapshot,
    setActiveEnterpriseProjectId,
    setEnterpriseBusy,
    setEnterpriseMessage,
    touchEnterprisePresence
  ]);

  return {
    openEnterpriseProject,
    restoreEnterpriseProjectRevision,
    runEnterpriseAnalysis,
    saveEnterpriseProject
  };
}
