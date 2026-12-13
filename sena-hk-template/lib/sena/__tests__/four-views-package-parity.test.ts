import { describe, expect, it } from "vitest";
import { buildPlotSource } from "@/components/sena/four-views/data";
import { simulate } from "@/scripts/four-views/simulate";
import { generateTeachers } from "@/scripts/four-views/teacher-design";
import { buildSenaEnaManifest, senaEnaRotationReference } from "../ena-manifest";
import { buildSenaEnaPlotComposition } from "../ena-plot-model";
import { buildSenaModel } from "../model";
import { buildSenaReport } from "../report";
import { buildSenaReliabilityDashboard, senaIrrNominalAlpha } from "../reliability";
import { SENA_DETERMINISTIC_NUMERICAL_RUNTIME } from "../runtime-constants";
import { buildSenaProjectSnapshot, importSenaProjectSnapshot } from "../snapshot";

// Anchors from the original raw R 4.4.2 / rENA 0.3.1 run. The full CLI
// compares every cell to a fresh independent fit, including both denominators.
const sharedCases = [
  [10, 6, .3054746488404805, .14788760832774783, .237548041837592],
  [12, 9, .2239413586814862, .09040985963780868, .205467285819338],
  [14, 12, .1565388076681281, .13049923544088707, .152889301476901],
  [16, 6, .217297823596924, .115449143640691, .217297823596924]
] as const;
const design = { within: .6, between: .24, topic: .72 };

describe.each([undefined, SENA_DETERMINISTIC_NUMERICAL_RUNTIME])("R package projections (%s)", numericalRuntime => {
  it("fits the original Reflect stress case without ridge bias, including its centroids and fit", () => {
    const data = generateTeachers("unconstrained");
    const scoped = { ...data, coded_segments: data.coded_segments.filter(s => s.stage === "Reflect") };
    const out = buildSenaEnaManifest(scoped, { numericalRuntime }).outputs!;
    const question = out.nodePositions.find(n => n.code === "question")!;
    expect(Math.abs(Number(question.SVD1))).toBeCloseTo(24.7039378694405, 7);
    expect(Math.abs(Number(question.SVD2))).toBeCloseTo(9.29560900853182, 7);
    expect(Math.abs(Number(out.jenaRidgeNodePositions![0].SVD1))).toBeCloseTo(24.7038451819213, 7);
    expect(out.goodnessOfFit![0].pearson).toBeCloseTo(.989215563927672, 11);
    const plot = buildPlotSource(buildSenaModel(data, { numericalRuntime }));
    expect(plot.scope(plot.labels.indexOf("Reflect")).ena.nodes[0]).toEqual([question.SVD1, question.SVD2]);
  });

  it("gives an absent code the minimum-norm position, without inventing a coordinate", () => {
    const data = generateTeachers("alternating");
    const scoped = { ...data, coded_segments: data.coded_segments.filter(s => s.stage === "Plan") };
    const out = buildSenaEnaManifest(scoped, { numericalRuntime }).outputs!;
    expect(out.nodePositions.find(x => x.code === "revision")).toMatchObject({ SVD1: 0, SVD2: 0 });
  });

  it("uses the wide LQ path when a new window has fewer active people than its source", () => {
    const data = simulate(9637, { within: .45, between: .1, topic: .63 }, 4, 9).data;
    const reference = senaEnaRotationReference(buildSenaEnaManifest(data, { numericalRuntime, emitRotation: true }))!;
    const window = { ...data, coded_segments: data.coded_segments.filter(s => s.stage === "Reflect") };
    const shared = buildSenaEnaManifest(window, { numericalRuntime, projectInto: reference });
    expect(shared.outputs?.retainedVariance?.SVD1).toBeCloseTo(.413336483687051, 10);
    expect(shared.outputs?.retainedVariance?.SVD2).toBeCloseTo(.392152781197464, 10);
    const plot = buildSenaEnaPlotComposition(shared, data.people, data.codebook);
    expect(plot.variance).toEqual(shared.outputs!.retainedVariance);
    window.coded_segments = window.coded_segments.filter(s => s.personId !== data.people[0].id);
    const smaller = buildSenaEnaManifest(window, { numericalRuntime, projectInto: reference });
    expect(smaller.outputs?.rotation?.retainedBasis).toEqual(reference.retainedBasis);
  });

  sharedCases.forEach(([people, turns, x, y, full], i) => {
    it(`retains the source SVD subspace for ${people} people across serialised projections`, () => {
      const data = simulate(50001 + i, design, people, turns).data;
      const source = buildSenaEnaManifest(data, { numericalRuntime, emitRotation: true });
      const window = { ...data, coded_segments: data.coded_segments.filter(s => s.stage === "Teach") };
      const project = (prior: typeof source) => buildSenaEnaManifest(window, {
        numericalRuntime, projectInto: JSON.parse(JSON.stringify(senaEnaRotationReference(prior)))
      });
      const shared = project(source);
      const out = shared.outputs!;
      expect(out.rotationVariance!.SVD1).toBeCloseTo(full, 11);
      expect(out.retainedVariance?.SVD1).toBeCloseTo(x, 10);
      expect(out.retainedVariance?.SVD2).toBeCloseTo(y, 10);
      expect(out.variance.SVD1).toBeCloseTo(x / (x + y), 10);
      expect(out.nodePositions).toEqual(source.outputs!.nodePositions);
      expect(project(shared).outputs!.retainedVariance).toEqual(out.retainedVariance);
    });
  });
});

it("rejects a nonorthogonal borrowed basis and distinguishes a legacy axes-only reference", () => {
  const data = simulate(50001, design, 10, 6).data;
  const ref = senaEnaRotationReference(buildSenaEnaManifest(data, { emitRotation: true }))!;
  const broken = structuredClone(ref);
  broken.retainedBasis![0][0] += .1;
  expect(buildSenaEnaManifest(data, { projectInto: broken }).status).toBe("skipped");
  delete ref.retainedBasis;
  const old = buildSenaEnaManifest(data, { projectInto: ref });
  expect(old.status).toBe("computed");
  expect(old.outputs!.retainedVariance).toBeUndefined();
  expect(old.warnings.join(" ")).toContain("source SVD subspace");
  expect(senaEnaRotationReference(old)!.retainedBasis).toBeUndefined();
});

it("replays the old node fit exactly and rejects mixed, omitted or edited evidence", () => {
  const model = buildSenaModel(simulate(50001, design, 10, 6).data);
  const snapshot = buildSenaProjectSnapshot(model);
  const legacy = buildSenaEnaManifest(model.dataset, {}, "jena-ridge");
  const current = snapshot.report.enaManifest.outputs!;
  expect(current.nodePositions).not.toEqual(legacy.outputs!.nodePositions);
  expect(current.jenaRidgeNodePositions).toEqual(legacy.outputs!.nodePositions);
  expect(importSenaProjectSnapshot(snapshot).report.enaManifest.outputs).toEqual(current);
  const saved = structuredClone(snapshot);
  saved.report = buildSenaReport(model, { title: saved.title, generatedAt: saved.generatedAt }, "jena-ridge");
  expect(importSenaProjectSnapshot(saved).report.enaManifest).toEqual(legacy);
  saved.report.enaManifest.outputs!.nodePositions[0].SVD1 = 0;
  expect(() => importSenaProjectSnapshot(saved)).toThrow(/canonical/);
  const mixed = structuredClone(snapshot);
  delete mixed.report.enaManifest.outputs!.jenaRidgeNodePositions;
  expect(() => importSenaProjectSnapshot(mixed)).toThrow(/canonical/);
  current.jenaRidgeNodePositions![0].SVD1 = 0;
  expect(() => importSenaProjectSnapshot(snapshot)).toThrow(/canonical/);
});

describe("irr 0.85 and icr 0.6.6 nominal alpha", () => {
  const rows = [[0, 0, 1, 1], [0, 1, 1, 0], [1, 1, 1, 1], [0, 0, 0, 0]];
  function dashboard(count: number, missing = false) {
    const annotations = rows.flatMap((row, item) => row.slice(0, count).map((v, coder) => ({
      itemId: String(item), coderId: String(coder), codeId: "A", value: Boolean(v)
    })));
    return buildSenaReliabilityDashboard(missing ? annotations.slice(1) : annotations,
      missing ? { skippedCells: [{ itemId: "0", coderId: "0", codeIds: ["A"] }] } : {});
  }

  it.each([[3, 13 / 36, 7 / 18], [4, 25 / 72, 3 / 8]])("distinguishes complete %i-coder counts from the gate estimate", (count, irr, icr) => {
    const result = dashboard(count);
    expect(result.krippendorffAlphaNominalRaw).toBeCloseTo(icr, 13);
    expect(senaIrrNominalAlpha(result)).toBeCloseTo(irr, 13);
    expect(result.claimEligibilityInputs.krippendorffAlphaNominal).toBeCloseTo(icr, 13);
  });

  it("keeps the shared definition for two coders and for a matrix with an explicit missing cell", () => {
    const pair = dashboard(2);
    expect(senaIrrNominalAlpha(pair)).toBe(pair.krippendorffAlphaNominalRaw);
    const missing = dashboard(3, true);
    expect(senaIrrNominalAlpha(missing)).toBeCloseTo(1 / 3, 13);
    expect(senaIrrNominalAlpha(missing)).toBe(missing.krippendorffAlphaNominalRaw);
    expect(senaIrrNominalAlpha(dashboard(1))).toBeNull();
  });
});
