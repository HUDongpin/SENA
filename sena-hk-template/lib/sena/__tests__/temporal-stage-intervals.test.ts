import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createFileEnterpriseStateStore, emptyEnterpriseDb } from "../enterprise/state";
import { buildSenaMatrixFingerprints } from "../fusion-math";
import { projectSenaLegacyStageModel } from "../legacy-stage-intervals";
import { buildSenaModel, scopeSenaDatasetToWindow } from "../model";
import * as modelRuntime from "../model";
import { lessonStudySenaContract } from "../pilot-assets";
import { buildSenaProjectSnapshot, importSenaProjectSnapshot } from "../snapshot";
import { buildSenaTemporalRuntimeTrace } from "../temporal-runtime";
import type { SenaDataset } from "../types";

function stageDataset(): SenaDataset {
  const utterances = [
    { id: "u1", stage: "Plan", turnIndex: 50 },
    { id: "u2", stage: "Plan", turnIndex: 51 },
    { id: "u3", stage: "Teach", turnIndex: 80 },
    { id: "u4", stage: "Reflect", turnIndex: 111 }
  ].map((row) => ({
    ...row,
    personId: "p1",
    unitId: "synthetic-lesson",
    stanzaId: row.id,
    text: `Synthetic ${row.stage} evidence.`
  }));
  return {
    people: [{ id: "p1", label: "P1", role: "Participant", group: "Synthetic" }],
    interactions: [{ source: "p1", target: "p1", channel: "Synthetic", stage: "Untimed", evidence: "Untimed stage." }],
    utterances,
    coded_segments: utterances.map(({ id, ...row }, index) => ({
      ...row,
      segmentId: `s${index + 1}`,
      utteranceId: id,
      codes: ["c1"]
    })),
    codebook: [{ id: "c1", label: "C1", family: "Synthetic", description: "Synthetic code.", color: "#2563eb" }]
  };
}

function prebugCurrentSnapshot(scopedStageIndex?: number, sourceDataset = stageDataset()) {
  const originalBuild = modelRuntime.buildSenaModel;
  const spy = vi.spyOn(modelRuntime, "buildSenaModel").mockImplementation((...args) => (
    projectSenaLegacyStageModel(originalBuild(...args))
  ));
  try {
    const timeline = buildSenaModel(sourceDataset);
    const activeTemporalWindow = scopedStageIndex === undefined ? null : timeline.temporal.windows[scopedStageIndex];
    const model = activeTemporalWindow ? buildSenaModel(scopeSenaDatasetToWindow(sourceDataset, activeTemporalWindow)) : timeline;
    return buildSenaProjectSnapshot(model, { generatedAt: "2026-10-01T00:00:00.000Z", sourceDataset, activeTemporalWindow });
  } finally {
    spy.mockRestore();
  }
}

describe("SENA stage temporal intervals", () => {
  it("uses actual stage turns and keeps the fallback for a stage without utterances or segments", () => {
    const model = buildSenaModel(stageDataset());
    expect(model.temporal.windows.map(({ label, startTurn, endTurn, id }) => ({ label, startTurn, endTurn, id })))
      .toEqual([
        { label: "Plan", startTurn: 50, endTurn: 51, id: "stage:0:50-51" },
        { label: "Teach", startTurn: 80, endTurn: 80, id: "stage:1:80-80" },
        { label: "Reflect", startTurn: 111, endTurn: 111, id: "stage:2:111-111" },
        { label: "Untimed", startTurn: 4, endTurn: 4, id: "stage:3:4-4" }
      ]);
  });

  it("carries actual intervals through temporal traces and restorable snapshots without changing matrix fingerprints", () => {
    const dataset = stageDataset();
    const model = buildSenaModel(dataset);
    const generatedAt = "2026-10-01T00:00:00.000Z";
    const trace = buildSenaTemporalRuntimeTrace(dataset, model.options, { generatedAt });
    expect(trace.transitions[0].turnSpan).toBe("50-80");
    expect(trace.windows[1].window.startTurn).toBe(80);

    const shifted = structuredClone(dataset);
    for (const row of [...shifted.utterances, ...shifted.coded_segments]) row.turnIndex += 200;
    expect(buildSenaMatrixFingerprints(buildSenaModel(shifted))).toEqual(buildSenaMatrixFingerprints(model));

    const snapshot = buildSenaProjectSnapshot(model, { generatedAt });
    expect(snapshot.analysis.temporal.windows[1].startTurn).toBe(80);
    expect(snapshot.report.figures.temporalTrace.windows[1].startTurn).toBe(80);
    const restored = importSenaProjectSnapshot(JSON.stringify(snapshot));
    expect(restored.analysis.temporal).toEqual(model.temporal);
  });

  it.each([undefined, 0, 1])("restores genuine prebug current-v2 stage snapshots (scopedStageIndex=%s)", (scopedStageIndex) => {
    const snapshot = prebugCurrentSnapshot(scopedStageIndex);
    expect(snapshot.report.fusionMathAudit.sourceSchemaVersion).toBe(snapshot.report.fusionMathAudit.schemaVersion);
    expect(snapshot.report.codingReliabilityGate.sourceSchemaVersion).toBe(snapshot.report.codingReliabilityGate.schemaVersion);
    expect(importSenaProjectSnapshot(JSON.stringify(snapshot))).toEqual(snapshot);
  });

  it("distinguishes old and corrected full-source traces when the scoped first-stage intervals are identical", () => {
    const historical = prebugCurrentSnapshot(0, lessonStudySenaContract);
    const timeline = buildSenaModel(lessonStudySenaContract);
    const activeTemporalWindow = timeline.temporal.windows[0];
    const corrected = buildSenaProjectSnapshot(
      buildSenaModel(scopeSenaDatasetToWindow(lessonStudySenaContract, activeTemporalWindow)),
      { generatedAt: historical.generatedAt, sourceDataset: lessonStudySenaContract, activeTemporalWindow }
    );
    expect(historical.analysis.temporal).toEqual(corrected.analysis.temporal);
    expect(historical.analysis.temporalRuntimeTrace).not.toEqual(corrected.analysis.temporalRuntimeTrace);
    expect(importSenaProjectSnapshot(historical)).toEqual(historical);
    expect(importSenaProjectSnapshot(corrected)).toEqual(corrected);

    historical.analysis.temporalRuntimeTrace = corrected.analysis.temporalRuntimeTrace;
    expect(() => importSenaProjectSnapshot(historical))
      .toThrow(/persisted analysis does not match the canonical dataset and build options/);
  });

  it("reads persisted enterprise state containing a prebug current-v2 project and revision", () => {
    const snapshot = prebugCurrentSnapshot();
    const db = emptyEnterpriseDb();
    const datasetCounts = snapshot.source.sourceDatasetCounts;
    db.projects.push({
      id: "synthetic-project", teamId: "synthetic-team", ownerId: "synthetic-user", currentVersion: 1,
      title: snapshot.title, description: "Synthetic stage compatibility regression.", snapshot, datasetCounts,
      activeWindowLabel: "Full conversation", claimUse: snapshot.report.claimReadinessGate.claimUse,
      createdAt: snapshot.generatedAt, updatedAt: snapshot.generatedAt
    });
    db.projectRevisions.push({
      id: "synthetic-revision", projectId: "synthetic-project", teamId: "synthetic-team", userId: "synthetic-user",
      version: 1, summary: "Synthetic initial revision.", snapshot, datasetCounts,
      activeWindowLabel: "Full conversation", claimUse: snapshot.report.claimReadinessGate.claimUse,
      createdAt: snapshot.generatedAt
    });
    const dbDir = mkdtempSync(join(tmpdir(), "sena-stage-compatibility-"));
    const file = join(dbDir, "enterprise-db.json");
    const serialized = JSON.stringify(db);
    writeFileSync(file, serialized);
    try {
      const restored = createFileEnterpriseStateStore({ dbDir, createEmptyDb: emptyEnterpriseDb }).read();
      expect(restored.projects[0].snapshot).toEqual(snapshot);
      expect(restored.projectRevisions[0].snapshot).toEqual(snapshot);
      expect(readFileSync(file, "utf8")).toBe(serialized);
    } finally {
      rmSync(dbDir, { recursive: true, force: true });
    }
  });

  it("rejects a mixed historical temporal cache on a corrected current-v2 snapshot", () => {
    const model = buildSenaModel(stageDataset());
    const snapshot = buildSenaProjectSnapshot(model, { generatedAt: "2026-10-01T00:00:00.000Z" });
    const historicalTemporal = projectSenaLegacyStageModel(model).temporal;
    snapshot.analysis.temporal = structuredClone(historicalTemporal);
    snapshot.report.figures.temporalTrace = structuredClone(historicalTemporal);
    expect(() => importSenaProjectSnapshot(JSON.stringify(snapshot)))
      .toThrow(/persisted analysis does not match the canonical dataset and build options/);
  });

  it.each(["window", "transition", "narrative", "evidence"] as const)("rejects tampered %s metadata on a prebug current-v2 snapshot", (surface) => {
    const snapshot = prebugCurrentSnapshot();
    if (surface === "window") snapshot.analysis.temporal.windows[0].startTurn += 1;
    if (surface === "transition") snapshot.report.figures.temporalRuntimeTransitions[0].turnSpan = "50-80";
    if (surface === "narrative") snapshot.report.figures.temporalRuntimeNarrative[0].turns = "50-51";
    if (surface === "evidence") {
      const snippet = snapshot.report.evidenceSnippets.find((item) => item.source === "temporal-window")!;
      expect(snippet).toBeDefined();
      snippet.sourceId = "stage:0:50-51";
    }
    expect(() => importSenaProjectSnapshot(snapshot))
      .toThrow(/persisted analysis does not match the canonical dataset and build options/);
  });
});
