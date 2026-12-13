import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEnterpriseProjectActions, type EnterpriseProjectActionsOptions } from "../../../components/sena/workspace/use-enterprise-project-actions";
import * as actions from "../../../components/sena/workspace/enterprise-actions";
import { createWorkspaceOperationScope } from "../../../components/sena/workspace/workspace-operation-scope";
import type { SenaProjectSnapshot } from "../types";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function project(id: string) {
  return { id, teamId: "team-1", title: id, currentVersion: 1, snapshot: { title: id } as SenaProjectSnapshot } as actions.EnterpriseProjectActionResponse["project"];
}

function mount(overrides: Partial<EnterpriseProjectActionsOptions> = {}) {
  const store = { active: "A", dataset: "A", message: "", busy: false };
  const restore = vi.fn(async (snapshot: SenaProjectSnapshot, _name: string, isCurrent?: () => boolean) => {
    if (!isCurrent || isCurrent()) store.dataset = snapshot.title;
  });
  let hook!: ReturnType<typeof useEnterpriseProjectActions>;
  function Harness() {
    hook = useEnterpriseProjectActions({
      enterpriseUserPresent: true, activeEnterpriseTeamId: "team-1", activeEnterpriseTeamName: "Synthetic team",
      activeEnterpriseProjectId: store.active, reportTitle: "A", modelSummary: { people: 1, concepts: 1 },
      enterpriseProjects: [project("A"), project("B")], enterpriseCollaboration: null,
      enterpriseJsonHeaders: async () => ({}), buildCurrentProjectSnapshot: () => ({ title: "A" } as SenaProjectSnapshot),
      restoreProjectSnapshot: restore,
      refreshEnterpriseState: async () => undefined, refreshEnterpriseCollaboration: async () => undefined,
      touchEnterprisePresence: async () => undefined,
      setEnterpriseBusy: (value) => { store.busy = typeof value === "function" ? value(store.busy) : value; },
      setEnterpriseMessage: (value) => { store.message = typeof value === "function" ? value(store.message) : value; },
      setActiveEnterpriseProjectId: (value) => { store.active = typeof value === "function" ? value(store.active) : value; },
      setEnterpriseAnalysisRuns: () => undefined,
      ...overrides
    });
    return null;
  }
  renderToStaticMarkup(createElement(Harness));
  return { store, hook, restore };
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("workspace project action races", () => {
  it("activates a selection only after the project has opened", async () => {
    const source = readFileSync(new URL("../../../components/sena/workspace/use-sena-fusion-workspace-main-shell-props.ts", import.meta.url), "utf8");
    const callback = source.slice(source.indexOf("onProjectChange: (projectId: string) => {"), source.indexOf("onSaveEnterpriseProject: saveEnterpriseProject"));
    expect(callback).not.toContain("setActiveEnterpriseProjectId(projectId)");
    vi.spyOn(actions, "openEnterpriseProjectAction").mockRejectedValue(new Error("Synthetic open failure"));
    const { hook, store } = mount();
    await hook.openEnterpriseProject("B");
    expect(store.active).toBe("A");
    expect(store.dataset).toBe("A");
    expect(store.message).toContain("Synthetic open failure");
  });

  it("ignores an older open that resolves after the newer selection", async () => {
    const old = deferred<actions.EnterpriseProjectActionResponse>();
    vi.spyOn(actions, "openEnterpriseProjectAction").mockImplementation(async ({ projectId }) => projectId === "old" ? old.promise : { project: project(projectId) });
    const { hook, store } = mount();
    const pending = hook.openEnterpriseProject("old");
    await hook.openEnterpriseProject("B");
    old.resolve({ project: project("old") });
    await pending;
    expect(store.dataset).toBe("B");
    expect(store.active).toBe("B");
  });

  it("deselecting a project invalidates an unfinished open", async () => {
    const request = deferred<actions.EnterpriseProjectActionResponse>();
    vi.spyOn(actions, "openEnterpriseProjectAction").mockReturnValue(request.promise);
    const { hook, store } = mount();
    const pending = hook.openEnterpriseProject("B");
    await hook.openEnterpriseProject("");
    request.resolve({ project: project("B") });
    await pending;
    expect(store.dataset).toBe("A");
    expect(store.active).toBe("");
  });

  it("does not reactivate a saved project after opening another project", async () => {
    const saved = deferred<actions.EnterpriseProjectActionResponse>();
    vi.spyOn(actions, "saveEnterpriseProjectAction").mockReturnValue(saved.promise);
    vi.spyOn(actions, "openEnterpriseProjectAction").mockResolvedValue({ project: project("B") });
    const { hook, store } = mount();
    const pending = hook.saveEnterpriseProject();
    await hook.openEnterpriseProject("B");
    saved.resolve({ project: project("A") });
    await pending;
    expect(store.dataset).toBe("B");
    expect(store.active).toBe("B");
    expect(store.message).toContain("B opened");
  });

  it("keeps the newer pending project request busy when the obsolete open finishes", async () => {
    const first = deferred<actions.EnterpriseProjectActionResponse>();
    const second = deferred<actions.EnterpriseProjectActionResponse>();
    vi.spyOn(actions, "openEnterpriseProjectAction").mockImplementation(({ projectId }) => projectId === "old" ? first.promise : second.promise);
    const { hook, store } = mount();
    const old = hook.openEnterpriseProject("old");
    const current = hook.openEnterpriseProject("B");
    first.resolve({ project: project("old") });
    await old;
    expect(store.busy).toBe(true);
    second.resolve({ project: project("B") });
    await current;
    expect(store.busy).toBe(false);
    expect(store.active).toBe("B");
  });

  it("checks account/team scope again after waiting for secure headers", async () => {
    const headers = deferred<Record<string, string>>();
    const scope = createWorkspaceOperationScope();
    scope.setScope("user-A/team-1");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const { hook, store } = mount({ operationScope: scope, enterpriseJsonHeaders: () => headers.promise });
    const pending = hook.saveEnterpriseProject();
    scope.setScope("user-B/team-2");
    headers.resolve({});
    await pending;
    expect(fetch).not.toHaveBeenCalled();
    expect(store.message).toBe("");
    expect(store.busy).toBe(false);
  });

  it("ignores a save after another CSV addition even while earlier CSVs remain valid", async () => {
    const saved = deferred<actions.EnterpriseProjectActionResponse>();
    vi.spyOn(actions, "saveEnterpriseProjectAction").mockReturnValue(saved.promise);
    const scope = createWorkspaceOperationScope();
    const olderCsvIsCurrent = scope.begin("append");
    const { hook, store } = mount({ operationScope: scope });
    const pending = hook.saveEnterpriseProject();
    scope.begin("append");
    saved.resolve({ project: project("saved") });
    await pending;
    expect(olderCsvIsCurrent()).toBe(true);
    expect(store.active).toBe("A");
    expect(store.message).toBe("");
  });
});
