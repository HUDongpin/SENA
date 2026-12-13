import type { ChangeEvent } from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useContractUploadAction } from "../../../components/sena/workspace/use-contract-upload-action";
import { useDataImportMappedTableActions } from "../../../components/sena/workspace/use-data-import-mapped-table-actions";
import { useProjectSnapshotRestoreAction, type ProjectSnapshotRestoreActionOptions } from "../../../components/sena/workspace/use-project-snapshot-restore-action";
import { createWorkspaceOperationScope } from "../../../components/sena/workspace/workspace-operation-scope";
import type { UploadedSenaTable } from "../../../components/sena/workspace/uploaded-table-mapper";
import { createEmptySenaDataset } from "../import";
import { buildSenaModel } from "../model";
import { buildSenaProjectSnapshot } from "../snapshot";
import { lessonStudySenaContract } from "../pilot-assets";
import { POST as restoreSnapshotRoute } from "../../../app/api/sena/snapshot/restore/route";
import type { SenaDataset } from "../types";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function resolve<T>(value: T | ((previous: T) => T), previous: T): T {
  return typeof value === "function" ? (value as (value: T) => T)(previous) : value;
}
function mount(tables: UploadedSenaTable[] = []) {
  const scope = createWorkspaceOperationScope();
  const store = { dataset: createEmptySenaDataset(), tables, error: null as string | null, loading: false };
  const noop = () => undefined;
  let hook!: ReturnType<typeof useContractUploadAction> & ReturnType<typeof useDataImportMappedTableActions> & ReturnType<typeof useProjectSnapshotRestoreAction>;
  function Harness() {
    const common = {
      operationScope: scope,
      setDataset: (value: SenaDataset | ((current: SenaDataset) => SenaDataset)) => { store.dataset = resolve(value, store.dataset); },
      setUploadedTables: (value: UploadedSenaTable[] | ((current: UploadedSenaTable[]) => UploadedSenaTable[])) => { store.tables = resolve(value, store.tables); },
      setImportError: (value: string | null | ((current: string | null) => string | null)) => { store.error = resolve(value, store.error); },
      setLocalEnterpriseImportResult: noop, setLocalEnterpriseReliabilityResult: noop, setLocalEnterpriseValidationResult: noop,
      setDemoManualReviews: noop, setImportMessage: noop, setWorkspaceRailMode: noop, uploadedTables: store.tables
    };
    const mapped = useDataImportMappedTableActions({
      ...common, downloadText: noop, setInterpretation: noop, setLimitations: noop, setNextActions: noop,
      setReportTitle: noop, setReviewer: noop, setReviewStatus: noop, setSelectedId: noop,
      setIsLoadingSample: (value) => { store.loading = resolve(value, store.loading); }
    });
    const restore = useProjectSnapshotRestoreAction(new Proxy(common, {
      get: (target, key) => key in target ? target[key as keyof typeof target] : noop
    }) as unknown as ProjectSnapshotRestoreActionOptions);
    const upload = useContractUploadAction({
      ...common, commitUploadedTables: mapped.commitUploadedTables, applyDemoVerificationManualReviews: noop,
      importFilesViaEnterpriseApi: async () => undefined, ...restore
    });
    hook = { ...mapped, ...upload, ...restore };
    return null;
  }
  renderToStaticMarkup(createElement(Harness));
  return { hook, store, scope };
}
function upload(hook: ReturnType<typeof mount>["hook"], name: string, text: string | Promise<string>) {
  const input = { files: [{ name, lastModified: 1, text: async () => text }], value: name };
  return { input, done: hook.handleContractUpload({ currentTarget: input } as unknown as ChangeEvent<HTMLInputElement>) };
}
const csv = (id: string) => `person_id,label,role\n${id},${id},teacher\n`;
const contract = { ...createEmptySenaDataset(), people: [{ id: "sample", label: "Sample", role: "teacher", group: "", initials: "S" }] };
afterEach(() => vi.unstubAllGlobals());

describe("workspace import action races", () => {
  it("keeps Clear effective when a sample response arrives later", async () => {
    const response = deferred<Response>();
    vi.stubGlobal("fetch", vi.fn(() => response.promise));
    const { hook, store } = mount();
    const pending = hook.loadLessonStudySample();
    hook.clearContract();
    response.resolve(new Response(JSON.stringify(contract)));
    await pending;
    expect(store.dataset.people).toEqual([]);
    expect(store.loading).toBe(false);
  });

  it("appends both concurrently read CSV batches", async () => {
    const slow = deferred<string>();
    const { hook, store } = mount();
    const first = upload(hook, "people-one.csv", slow.promise);
    await upload(hook, "people-two.csv", csv("B")).done;
    slow.resolve(csv("A"));
    await first.done;
    expect(store.tables.map((table) => table.rows[0].person_id).sort()).toEqual(["A", "B"]);
    expect(store.dataset.people.map((person) => person.id).sort()).toEqual(["A", "B"]);
  });

  it("does not resurrect a CSV batch after Clear", async () => {
    const slow = deferred<string>();
    const { hook, store } = mount();
    const pending = upload(hook, "people.csv", slow.promise);
    hook.clearContract();
    slow.resolve(csv("A"));
    await pending.done;
    expect(store.tables).toEqual([]);
    expect(store.dataset.people).toEqual([]);
  });

  it("does not revert an existing remap when another CSV read finishes", async () => {
    const table: UploadedSenaTable = { id: "existing", name: "people.csv", table: "people", columns: ["id", "name", "alias"], rows: [{ id: "A", name: "Old", alias: "New" }], mapping: { id: "id", label: "name" } };
    const slow = deferred<string>();
    const { hook, store } = mount([table]);
    const pending = upload(hook, "people-extra.csv", slow.promise);
    hook.updateTableField("existing", "label", "alias");
    slow.resolve(csv("B"));
    await pending.done;
    expect(store.tables.find((table) => table.id === "existing")?.mapping.label).toBe("alias");
    expect(store.dataset.people.find((person) => person.id === "A")?.label).toBe("New");
  });

  it("reports a failed JSON preflight read and resets the input for retry", async () => {
    const { hook, store } = mount();
    const failed = deferred<string>();
    const pending = upload(hook, "contract.json", failed.promise);
    failed.reject(new Error("Synthetic read failure"));
    await expect(pending.done).resolves.toBeUndefined();
    expect(store.error).toContain("Synthetic read failure");
    expect(pending.input.value).toBe("");
  });

  it("does not hydrate a canonically validated snapshot after Clear", async () => {
    const gate = deferred<void>();
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      await gate.promise;
      return restoreSnapshotRoute(new Request(new URL(String(input), "http://localhost"), init));
    });
    const snapshot = buildSenaProjectSnapshot(buildSenaModel(lessonStudySenaContract), { sourceDataset: lessonStudySenaContract });
    const { hook, store } = mount();
    const pending = hook.restoreProjectSnapshot(snapshot, "synthetic-snapshot.json");
    hook.clearContract();
    gate.resolve();
    await pending;
    expect(store.dataset.people).toEqual([]);
    expect(store.error).toBeNull();
  });
});
