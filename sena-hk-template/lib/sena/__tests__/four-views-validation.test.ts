import { describe, expect, it } from "vitest";
import { buildPlotSource, layers } from "@/components/sena/four-views/data";
import { allLayers, displayFor } from "@/components/sena/four-views/display";
import { showcase } from "@/components/sena/four-views/showcase";
import teachers from "@/public/sena-examples/sena-showcase-contract.json";
import { generateTeachers } from "@/scripts/four-views/teacher-design";
import { simulate } from "@/scripts/four-views/simulate";
import { buildSenaDataContractAudit } from "../data-contract-audit";
import { buildSenaEnaManifest, senaEnaRotationReference } from "../ena-manifest";
import { buildSenaFusionMathAudit } from "../fusion-math";
import { buildSenaReport, buildSenaValidation } from "../report";
import { buildSenaProjectSnapshot, importSenaProjectSnapshot } from "../snapshot";
import { importSenaJsonContract } from "../import";
import { buildSenaGroupComparison, normalizeSenaGroupComparisonValidationResult } from "../inference";
import { buildSenaModel, scopeSenaDatasetToWindow } from "../model";
import { SENA_DETERMINISTIC_NUMERICAL_RUNTIME as numericalRuntime } from "../runtime-constants";

const dataset = importSenaJsonContract(teachers).dataset;

describe("Simulated teacher tables", () => {
  it("rebuilds the public file and links each reply to a unique source turn", () => {
    expect(generateTeachers("alternating")).toEqual(teachers);
    expect(dataset.metadata?.datasetVersion).toBe("sena-teachers-simulated-v2");
    expect(buildSenaDataContractAudit(dataset).status).toBe("valid");
    expect(dataset.utterances).toHaveLength(260);
    expect(new Set(dataset.interactions.map(r => r.turnIndex)).size).toBe(128);
    for (const reply of dataset.interactions) {
      expect(dataset.utterances[reply.turnIndex! - 1]).toMatchObject({ personId: reply.source, stage: reply.stage });
    }
    for (const [i, row] of dataset.coded_segments.entries()) {
      const before = dataset.coded_segments[i - 1];
      if (before && before.unitId === row.unitId && before.stanzaId === row.stanzaId)
        expect(row.personId).not.toBe(before.personId);
    }
  });

  it("reproduces every calibrated margin, and fits each ENA plane to actual rows", () => {
    const model = buildSenaModel(dataset, { numericalRuntime });
    const plot = buildPlotSource(model);
    expect(plot.labels).toEqual(showcase.scopes.map(s => s.label));
    expect(plot.max).toEqual({ S: 14, W: 21, B: 11 });
    const cuts = [[28, 34, 83], [9, 15, 33], [9, 8, 31], [7, 18, 37]];
    for (const [i, target] of showcase.scopes.entries()) {
      const scope = plot.scope(i);
      for (const key of layers) expect([...scope[key]].sort()).toEqual([...target[key]].sort());
      const shown = displayFor(plot, scope, "fusion", .16, allLayers);
      expect(layers.map(l => shown[l].drawn)).toEqual(cuts[i]);
      expect(scope.people).toEqual(target.people);
      expect(scope.codes).toEqual(target.codes);
      expect(scope.turns).toEqual(target.turns);
      expect(scope.segments).toBe(target.segments);
      expect(scope.interactions).toBe(target.interactions);
      expect(scope.ena.conversations).toBe(target.ena.conversations);
      expect(scope.ena.units).toBe(10);
      expect(scope.ena.variance).not.toEqual(target.ena.variance);
      const fit = i ? buildSenaModel(scopeSenaDatasetToWindow(dataset, model.timeline[i - 1]), model.options) : model;
      expect(buildSenaFusionMathAudit(fit).status).toBe("verified");
      expect(fit.matrices.fusion.values).toHaveLength(19);
      expect(fit.matrices.G.raw.flat().reduce((s, x) => s + x, 0)).toBe([1411, 457, 373, 581][i]);
      const ena = buildSenaEnaManifest(fit.dataset, { numericalRuntime }).outputs!;
      expect(scope.ena.variance).toEqual(ena.dimensions.map(dim => ena.rotationVariance![dim]));
      expect(scope.ena.points.every(Boolean) && scope.ena.nodes.every(Boolean)).toBe(true);
    }
  });

  it("separates a pure turn reordering from a social weight perturbation", () => {
    const base = buildSenaModel(dataset, { numericalRuntime });
    const changed = structuredClone(dataset);
    changed.interactions[0].weight! += .5;
    const alter = buildSenaModel(changed, { numericalRuntime });
    expect(alter.matrices.S).not.toEqual(base.matrices.S);
    expect(alter.matrices.W).toEqual(base.matrices.W);
    expect(alter.matrices.B).toEqual(base.matrices.B);
    const alternate = buildSenaModel(generateTeachers("unconstrained"), { numericalRuntime });
    expect(alternate.matrices).toEqual(base.matrices);
    expect(buildPlotSource(alternate).scope(0).ena.points).not.toEqual(buildPlotSource(base).scope(0).ena.points);
  });
});

const synthetic = simulate(50001, { within: .6, between: .24, topic: .72 }, 10, 6).data;
describe("Independent numerical regressions", () => {
  it("counts every directed tie, independent reverse evidence, and unit-scoped bootstrap draw", () => {
    const data = structuredClone(synthetic);
    data.coded_segments[0].targetPersonIds = ["P01", "P02"];
    const model = buildSenaModel(data, { numericalRuntime });
    const report = buildSenaValidation(model);
    const totals = report.sensitivity.layerWeights.variants[0].fusionLayerTotals;
    for (const layer of ["social", "concept", "bridge"] as const) {
      expect(totals[layer]).toBeCloseTo(model.edges.filter(e => e.layer === layer).reduce((s, e) => s + e.scaledWeight, 0), 12);
    }
    for (const row of [...data.coded_segments, ...data.utterances]) row.stanzaId = row.unitId + "-" + row.stanzaId;
    const relabeled = buildSenaValidation(buildSenaModel(data, { numericalRuntime }));
    expect(report.nullModels.bootstrap).toEqual(relabeled.nullModels.bootstrap);
  });

  it("replays the exact previous report convention without accepting mixed or changed evidence", () => {
    const model = buildSenaModel(synthetic, { numericalRuntime });
    const saved = buildSenaProjectSnapshot(model);
    const previous = buildSenaReport(model, { title: saved.title, generatedAt: saved.generatedAt }, "legacy-aggregation");
    expect(previous.validation.aggregation).toBeUndefined();
    expect(previous.validation.nullModels.bootstrap).not.toEqual(saved.report.validation.nullModels.bootstrap);
    const hybrid = structuredClone(saved);
    delete hybrid.report.validation.aggregation;
    expect(() => importSenaProjectSnapshot(hybrid)).toThrow(/canonical/);
    saved.report = previous;
    expect(importSenaProjectSnapshot(saved).report.validation).toEqual(previous.validation);
    saved.report.validation.sensitivity.layerWeights.variants[0].fusionLayerTotals.social += .1;
    expect(() => importSenaProjectSnapshot(saved)).toThrow(/canonical/);
  });

  it("uses actual turn membership when timing excludes a same-stage interaction", () => {
    const data = structuredClone(synthetic);
    data.interactions[0].turnIndex = 1000;
    const coverage = buildSenaValidation(buildSenaModel(data)).stability.temporal.variants;
    expect(coverage[0].interactionCoverage).toBe(1);
    for (const v of coverage.slice(1)) expect(v.interactionCoverage).toBe(1 - 1 / data.interactions.length);
  });

  it("reopens a full five-table teacher snapshot under the standard work limit and rejects changed evidence", () => {
    const model = buildSenaModel(dataset, { numericalRuntime });
    const saved = buildSenaProjectSnapshot(model);
    const restored = importSenaProjectSnapshot(JSON.stringify(saved));
    expect(restored.report.claimReadinessGate.claimUse).toBe("exploratory-only");
    expect(restored.analysis.matrices).toEqual(model.matrices);
    saved.report.validation.nullModels.bootstrap.mean += .5;
    expect(() => importSenaProjectSnapshot(saved)).toThrow(/canonical/);
  });

  it("keeps the reference nodes and derives new centroids from those exact nodes", () => {
    const source = buildSenaEnaManifest(synthetic, { numericalRuntime, emitRotation: true });
    const prior = senaEnaRotationReference(source)!;
    const half = { ...synthetic, coded_segments: synthetic.coded_segments.filter(s => s.stage === "Teach") };
    const projected = buildSenaEnaManifest(half, { numericalRuntime, projectInto: prior }).outputs!;
    expect(projected.nodePositions).toEqual(source.outputs!.nodePositions);
    const nodes = new Map(projected.nodePositions.map(n => [n.code, n]));
    for (const [i, line] of projected.lineWeights.entries()) {
      const total = projected.adjacencyKey.reduce((s, e) => s + Number(line[e.name]), 0);
      for (const axis of projected.dimensions) {
        const expected = projected.adjacencyKey.reduce((s, e) => s + Number(line[e.name]) *
          (Number(nodes.get(e.source)![axis]) + Number(nodes.get(e.target)![axis])) / 2, 0);
        expect(projected.centroids[i][axis]).toBeCloseTo(total ? expected / total : 0, 11);
      }
    }
  });

  it("checks the node order and distinguishes historical axis-only projections", () => {
    const reference = senaEnaRotationReference(buildSenaEnaManifest(synthetic, { emitRotation: true }))!;
    const invalid = { ...reference, nodes: reference.nodes!.slice().reverse() };
    expect(buildSenaEnaManifest(synthetic, { projectInto: invalid }).status).toBe("skipped");
    delete reference.nodes;
    const previous = buildSenaEnaManifest(synthetic, { projectInto: reference });
    expect(previous.status).toBe("computed");
    expect(previous.warnings.join(" ")).toContain("Only the axes are shared");
  });

  it.each([["epistemicDiversity", 14325, .754, .747], ["conceptBrokerage", 14628, .047, .046]] as const)(
    "counts mathematically tied shuffles for %s and replays earlier exact-comparison evidence", (metric, seed, p, historicalP) => {
      const source = { dataset: synthetic };
      const now = buildSenaGroupComparison({ ...source, groupA: "A", groupB: "B", iterations: 999, seed, metric });
      expect(now.permutation.pTwoSided).toBe(p);
      expect(normalizeSenaGroupComparisonValidationResult(now, source)).toEqual(now);
      const previous = structuredClone(now);
      Reflect.deleteProperty(previous.permutation, "tieRule");
      expect(() => normalizeSenaGroupComparisonValidationResult(previous, source)).toThrow();
      previous.permutation.pTwoSided = historicalP;
      expect(normalizeSenaGroupComparisonValidationResult(previous, source)).toEqual(previous);
      const invalid = structuredClone(now);
      Object.assign(invalid.permutation, { tieRule: "unknown" });
      expect(() => normalizeSenaGroupComparisonValidationResult(invalid, source)).toThrow();
    });
});
