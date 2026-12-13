import { strict as assert } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { buildSenaModel } from "../../lib/sena/model";
import { buildSenaGroupComparison } from "../../lib/sena/inference";
import { buildSenaFusionAdjacency, senaLaplacianEigenmapDiagnostics } from "../../lib/sena/operators";
import { SENA_DETERMINISTIC_NUMERICAL_RUNTIME } from "../../lib/sena/runtime-constants";
import { simulate, type Design } from "./simulate";

const output = "../docs/validation/four-views";
const repeats = 5000;
const seed = 748291;
const iterations = 999;
const n = 16, rounds = 12;
const balanced = { within: .60, between: .24, topic: .72 };
const nullCase = { within: .42, between: .42, topic: .50 };
const designs: Record<string, Design> = {
  null: nullCase,
  socialOnly: { ...balanced, topic: .5 },
  codingOnly: { ...nullCase, topic: .72 },
  aligned: balanced,
  groupedStanzas: { ...balanced, groupedStanzas: true },
  shuffled: { ...balanced, shuffleTopics: true },
  codingNoise: { ...balanced, noise: .30 }
};
const options = { undirectedSocial: true, numericalRuntime: SENA_DETERMINISTIC_NUMERICAL_RUNTIME };
type Study = ReturnType<typeof simulate>;

function summary(xs: number[]) {
  assert(xs.length >= 2 && xs.every(Number.isFinite));
  const mean = xs.reduce((a, b) => a + b) / xs.length;
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1));
  return { n: xs.length, mean, mcse: sd / Math.sqrt(xs.length) };
}

// ARI for two balanced binary partitions. The arbitrary sign of the first
// non-constant eigenvector cannot change this index or the distance scores.
function evaluate(sim: Study, coordinates: number[][]) {
  const value = coordinates.slice(0, n).map(x => x[0]);
  assert(value.every(Number.isFinite));
  const sorted = value.map((x, i) => ({ x, i })).sort((a, b) => a.x - b.x);
  if (Math.abs(sorted[n / 2 - 1].x - sorted[n / 2].x) < 1e-10) return null;
  const k = sorted.slice(0, n / 2).reduce((sum, item) => sum + sim.labels[item.i], 0);
  const pairs = (x: number) => x * (x - 1) / 2;
  const same = 2 * (pairs(k) + pairs(n / 2 - k));
  const total = 2 * pairs(n / 2);
  const expected = total ** 2 / pairs(n);
  const ari = (same - expected) / (total - expected);
  // AUC of negative absolute distance for a fresh independent draw of dyads.
  // Group numerical ties before assigning half credit.
  const test = sim.dyads.map(({ i, j, tie }) => ({ d: Math.abs(value[i] - value[j]), tie }))
    .sort((a, b) => a.d - b.d);
  let wins = 0, positives = 0;
  for (let i = 0; i < test.length;) {
    let j = i, count = 0;
    while (j < test.length && test[j].d - test[i].d < 1e-10) count += Number(test[j++].tie);
    wins += (positives + count / 2) * (j - i - count);
    positives += count;
    i = j;
  }
  assert(positives > 0 && positives < test.length);
  return { ari, auc: wins / (positives * (test.length - positives)) };
}

function structural(sim: Study) {
  const model = buildSenaModel(sim.data, options);
  const { S, W, B_PC } = model.matrices;
  const blocks = { S: S.normalized, W: W.normalized, B: B_PC.normalized, gamma: 1 };
  const run = (matrix: number[][]) => {
    const eig = senaLaplacianEigenmapDiagnostics(matrix, { dimensions: 1 });
    return eig.zeroEigenvalueCount === 1 && eig.eigenvalues[2] - eig.eigenvalues[1] > 1e-9
      ? evaluate(sim, eig.coordinates) : null;
  };
  const full = model.operatorDiagnostics.embedding.laplacianEigenmaps;
  return {
    fusion: full.coordinates && full.eigenvalues && full.zeroEigenvalueCount === 1 &&
      full.eigenvalues[2] - full.eigenvalues[1] > 1e-9 ? evaluate(sim, full.coordinates) : null,
    social: run(blocks.S),
    bridge: run(buildSenaFusionAdjacency({ ...blocks, alpha: 0, beta: 0 })),
    withoutW: run(buildSenaFusionAdjacency({ ...blocks, alpha: 1, beta: 0 }))
  };
}

const metrics = ["ari", "auc"] as const;
const methods = ["fusion", "social", "bridge", "withoutW"] as const;
function recover(design: Design) {
  const rows = Array.from({ length: repeats }, (_, i) => structural(simulate(seed + i, design, n, rounds)));
  const results = Object.fromEntries(methods.map(m => [m, Object.fromEntries(metrics.map(metric =>
    [metric, summary(rows.flatMap(row => row[m] ? [row[m][metric]] : []))]))]));
  const paired = Object.fromEntries(methods.slice(1).map(m => [m, Object.fromEntries(metrics.map(metric =>
    [metric, summary(rows.flatMap(row => row[m] && row.fusion ? [row.fusion[metric] - row[m][metric]] : []))]))]));
  return { design, results, paired };
}

// Independent per-person counts permit an analytically known contrast.
// Exposure loss deliberately violates the equal-opportunity interpretation.
function inference(difference: number, dropA: boolean) {
  const target = rounds * difference;
  const expectedObserved = target - (dropA ? 3 * (1.5 + difference / 2) : 0);
  const observedCoverage: number[] = [];
  const estimates: number[] = [], rejection: number[] = [], coverage: number[] = [];
  for (let i = 0; i < repeats; i++) {
    const { data } = simulate(seed + 100000 + i, { ...nullCase, extraCodeDifference: difference }, n, rounds);
    if (dropA) {
      const omitted = new Set(data.utterances.filter(u => u.turnIndex > 9 * n &&
        data.people.find(p => p.id === u.personId)?.group === "A").map(u => u.turnIndex));
      data.utterances = data.utterances.filter(row => !omitted.has(row.turnIndex));
      data.coded_segments = data.coded_segments.filter(row => !omitted.has(row.turnIndex));
      data.interactions = data.interactions.filter(row => !omitted.has(row.turnIndex!));
    }
    const fit = buildSenaGroupComparison({ dataset: data, buildOptions: options, metric: "epistemicContribution",
      groupA: "A", groupB: "B", iterations, bootstrapIterations: iterations, seed: 100003 + i * 313 });
    observedCoverage.push(Number(fit.bootstrap.meanDifferenceLower <= expectedObserved &&
      fit.bootstrap.meanDifferenceUpper >= expectedObserved));
    estimates.push(fit.observedDifference);
    rejection.push(Number(fit.permutation.pTwoSided <= .05));
    coverage.push(Number(fit.bootstrap.meanDifferenceLower <= target && fit.bootstrap.meanDifferenceUpper >= target));
  }
  return { difference, dropA, target, expectedObserved, observedCoverage: summary(observedCoverage), estimated: summary(estimates),
    rejection: summary(rejection), intervalCoverage: summary(coverage) };
}

const structure = Object.fromEntries(Object.entries(designs).map(([key, d]) => {
  const result = recover(d);
  console.log(key, result.results.fusion);
  return [key, result];
}));
const comparisons = {
  null: inference(0, false), signal: inference(.20, false), exposureLoss: inference(0, true)
};
console.log(comparisons);
const report = { evidence: "simulation only", seed, repeats, n, rounds, iterations, options, structure, comparisons };
mkdirSync(output, { recursive: true });
writeFileSync(output + "/simulation.json", JSON.stringify(report, null, 2) + "\n");
