import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPlotSource } from "../../components/sena/four-views/data";
import { buildSenaEnaManifest, senaEnaRotationReference } from "../../lib/sena/ena-manifest";
import { buildSenaEnaNetwork } from "../../lib/sena/ena-network";
import { buildSenaGroupComparisonSuite } from "../../lib/sena/inference";
import { buildSenaValidation } from "../../lib/sena/report";
import { buildSenaModel, scopeSenaDatasetToWindow } from "../../lib/sena/model";
import {
  senaCombinatorialLaplacian, senaEpsilonRegularizedRandomWalkLaplacian, senaOutDegreeRandomWalkDiagnostics,
  senaDirectedOutDegreeLaplacianDiagnostics,
  senaShortestPathDissimilarity, senaSymmetrizeMatrix, senaZeroInverseNormalizedLaplacian
} from "../../lib/sena/operators";
import { buildSenaReliabilityDashboard, senaIrrNominalAlpha } from "../../lib/sena/reliability";
import { SENA_DETERMINISTIC_NUMERICAL_RUNTIME } from "../../lib/sena/runtime-constants";
import type { SenaDataset, SenaManifestRow, SenaModel, SenaNumericalRuntime } from "../../lib/sena/types";
import { inputs, type CheckCase } from "./cases";

type Matrix = number[][];
type EnaReference = {
  units: string[]; codes: string[]; edges: string[]; dims: string[]; counts: Matrix; weights: Matrix;
  centered: Matrix; center: number[]; rotation: Matrix; points: Matrix; nodes: Matrix; centroids: Matrix | null;
  variance: number[]; varianceAll: number[]; retained: number; ridgeNodes: Matrix;
  spectrum: number[] | null; nodeRank: number; nodeCondition: number | null; pearson: number[] | null; spearman: number[] | null;
};
type Reference = {
  raw: Record<string, Matrix>; normalized: Record<string, Matrix>; fusion: Matrix; degreeVector: number[];
  direct: Matrix; Y: Matrix; independentCP: number; person: Record<string, number[]>; concept: Record<string, number[]>;
  sna: Record<string, unknown>; geodesics: Record<string, unknown>; community: Matrix; igraphExact: number;
  temporal: Matrix; spectral: Record<string, unknown>; ena?: EnaReference;
  layout?: { distances: Matrix; order: number[]; crossings?: number; forward?: number[]; reverse?: number[] };
  report?: { default: number[]; extended: number[]; sensitivity: Matrix };
  inference?: { statistics: Matrix; adjusted: number[] };
};
type Result = {
  versions: Record<string, string>; cases: Record<string, Reference>;
  reliability: { alpha: number; irrAlpha: number; pairAlpha: number; kappa: number[]; disagreements: number }[];
};
const output = "../docs/validation/four-views";
const input = inputs();
const source = JSON.stringify(input);

function runR() {
  const dir = mkdtempSync(join(tmpdir(), "sena-raw-r-"));
  try {
    const raw = join(dir, "input.json"), ref = join(dir, "reference.json");
    writeFileSync(raw, source);
    execFileSync("Rscript", ["--vanilla", "scripts/four-views/reference.R", raw, ref], { stdio: "inherit" });
    const bytes = readFileSync(ref);
    return { result: JSON.parse(bytes.toString("utf8")) as Result,
      referenceSHA256: createHash("sha256").update(bytes).digest("hex") };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

type Score = { cells: number; failed: number; maxAbs: number; tolerance: number; worst?: string };
const scores: Record<string, Score> = {};
// Keep all original package comparisons blocking under --strict, alongside
// the separate checks of jENA's ridge, complete variance and canonical alpha.
const direct: Record<string, Score> = {};
const sharedVariance: Record<string, { retained: number[]; rENA: number[]; full: number[] }> = {};
const profiles: Record<string, { rank: number; condition: number | null; axes: number; edges: number }> = {};
const failures: Record<string, { count: number; worst: string; expected: number; actual: number }> = {};
let context = "";
function check(metric: string, got: unknown, want: unknown, tolerance = 1e-10, ledger = scores) {
  const summary = ledger[metric] ??= { cells: 0, failed: 0, maxAbs: 0, tolerance };
  assert.equal(summary.tolerance, tolerance);
  const compare = (a: unknown, b: unknown, path: string) => {
    if (Array.isArray(b)) {
      assert(Array.isArray(a) && a.length === b.length, path + " array length mismatch");
      for (let i = 0; i < b.length; i++) compare(a[i], b[i], path + "[" + i + "]");
      return;
    }
    assert(typeof a === "number" && Number.isFinite(a) && typeof b === "number" && Number.isFinite(b),
      path + " expected two finite numbers, got " + a + " and " + b);
    const delta = Math.abs(a - b);
    summary.cells++;
    if (delta > summary.maxAbs) {
      summary.maxAbs = delta;
      summary.worst = path;
    }
    if (delta > tolerance) {
      summary.failed++;
      const group = context + " " + metric;
      const failure = failures[group] ??= { count: 0, worst: path, expected: b, actual: a };
      failure.count++;
      if (delta > Math.abs(failure.expected - failure.actual)) Object.assign(failure, { worst: path, expected: b, actual: a });
    }
  };
  compare(got, want, context + "/" + metric);
}

function distances(x: Matrix, squared = false) {
  return x.map(a => x.map(b => {
    const d2 = a.reduce((s, u, j) => s + (u - b[j]) ** 2, 0);
    return squared ? d2 : Math.sqrt(d2);
  }));
}
function partition(labels: number[]) {
  return labels.map(a => labels.map(b => Number(a === b)));
}
function compareSpectral(model: SenaModel, ref: Reference) {
  const A = model.matrices.fusion.values;
  const { mds, laplacianEigenmaps: map, commuteTime } = model.operatorDiagnostics.embedding;
  const sym = senaSymmetrizeMatrix(A);
  const x = ref.spectral;
  check("operators.L", senaCombinatorialLaplacian(A), x.laplacian);
  check("operators.symmetric", sym, x.symmetrized);
  check("operators.directedSpectrum", senaDirectedOutDegreeLaplacianDiagnostics(A).eigenvaluesOfSymmetrized,
    x.directedSpectrum, 1e-8);
  check("operators.normalizedL", senaZeroInverseNormalizedLaplacian(A), x.normalized);
  check("operators.regularizedL", senaEpsilonRegularizedRandomWalkLaplacian(A, .05), x.regularized);
  check("operators.transition", senaOutDegreeRandomWalkDiagnostics(A).transition, x.walk);
  check("embedding.availability", [map, mds, commuteTime].map(r => Number(r.available)),
    [x.eigenvalues, x.shortest, x.commute].map(r => Number(!!r)), 0);
  if (x.eigenvalues) check("embedding.eigenvalues", map.eigenvalues, x.eigenvalues, 1e-8);
  if (x.mapDistances) check("embedding.eigenmapDistances", distances(map.coordinates!), x.mapDistances, 1e-7);
  if (x.shortest) {
    check("embedding.shortestPaths", senaShortestPathDissimilarity(sym), x.shortest);
    check("embedding.commuteTimes", distances(commuteTime.coordinates!, true), x.commute, 1e-6);
    check("embedding.minGramEigenvalue", mds.minCenteredGramEigenvalue, x.minimumGramEigenvalue, 1e-7);
  }
  if (x.mdsDistances) {
    check("embedding.mdsDistances", distances(mds.coordinates!), x.mdsDistances, 1e-7);
    check("embedding.mdsStress", [mds.stress, mds.maxDistortion], [x.stress, x.maxDistortion], 1e-7);
  }
}

function compareModel(model: SenaModel, ref: Reference) {
  const matrices = model.matrices;
  for (const key of ["S", "W", "B_PC", "B_CP", "G"] as const) {
    check("raw." + key, matrices[key].raw, ref.raw[key], 0);
    check("normalized." + key, matrices[key].normalized, ref.normalized[key]);
  }
  assert.deepEqual(matrices.B, matrices.B_PC);
  check("raw.Y", matrices.Y.raw, ref.Y, 0);
  check("fusion.adjacency", matrices.fusion.values, ref.fusion);
  check("fusion.degree", model.operatorDiagnostics.degreeVector, ref.degreeVector);
  check("fusion.independentCP", Number(model.operatorDiagnostics.direction.independentBridgeMatrices), ref.independentCP, 0);
  const gh = ref.raw.G.map((row, i) => row.map(v => v / (ref.Y[i].reduce((s, w) => s + w, 0) || 1)));
  check("attribution.GHat", model.operatorDiagnostics.attribution.gHat.values, gh);
  model.pairReport.forEach((pair, j) => {
    const ids = ref.raw.G.map((row, i) => i).filter(i => ref.raw.G[i][j] > 0)
      .sort((a, b) => ref.raw.G[b][j] - ref.raw.G[a][j]).slice(0, 5);
    assert.deepEqual(pair.topContributors.map(c => c.id), ids.map(i => model.people[i].id));
    check("attribution.top5", pair.topContributors.map(c => [c.directWeight, c.supportingWeight]),
      ids.map(i => [ref.direct[i][j], ref.raw.G[i][j] - ref.direct[i][j]]), 0);
  });
  const { actors, graph } = model.socialReport;
  for (const key of ["degree", "strength", "betweenness"] as const) check("sna." + key, actors.map(a => a[key]), ref.sna[key]);
  for (const key of ["tieCount", "density", "reciprocity", "connected", "componentCount", "largestComponentSize"] as const)
    check("sna." + key, Number(graph[key]), ref.sna[key]);
  check("sna.component", partition(actors.map(a => a.component)), ref.sna.component, 0);
  for (const key of ["reachable", "closeness"] as const) check("geodist." + key, actors.map(a => a[key]), ref.geodesics[key]);
  check("geodist.averagePathLength", graph.averagePathLength, ref.geodesics.averagePathLength);
  check("deterministic.community", partition(actors.map(a => a.community)), ref.community, 0);
  check("deterministic.communityCount", graph.communityCount, new Set(ref.community.map(r => r.join())).size, 0);
  const people = model.nodes.filter(n => n.kind === "person");
  const codes = model.nodes.filter(n => n.kind === "concept");
  for (const key of input.comparison.metrics) check("person." + key, people.map(p => p.metrics[key]), ref.person[key]);
  for (const key of ["weightedDegree", "totalContribution"] as const)
    check("code." + key, codes.map(c => c.metrics[key]), ref.concept[key]);
  check("temporal." + model.options.temporal.mode, model.timeline.map(w => [w.startTurn, w.endTurn,
    w.segmentCount, w.interactionCount, w.rawSocialConnectivity, w.rawConceptConnectivity, w.rawBridgeIntegration,
    w.socialConnectivity, w.conceptConnectivity, w.bridgeIntegration]), ref.temporal);
  compareSpectral(model, ref);
}

function compareLayout(model: SenaModel, ref: NonNullable<Reference["layout"]>) {
  const source = buildPlotSource(model);
  check("layout.stressDistances", distances(source.people.map(p => p.xy)), ref.distances, 1e-7);
  const order = source.ranks.people.map((_, i) => i).sort((i, j) => source.ranks.people[i] - source.ranks.people[j]);
  const reversed = order[0] !== ref.order[0];
  if (reversed) order.reverse();
  check("layout.principalOrder", order, ref.order, 0);
  if (model.codes.length > 14) {
    const ids = source.ranks.codes.map((_, i) => i).sort((i, j) => source.ranks.codes[i] - source.ranks.codes[j]);
    check("layout.barycentre", ids, reversed ? ref.reverse : ref.forward, 0);
    return;
  }
  const ties = source.scope(0).B;
  let cost = 0;
  for (const [a, b, x] of ties) for (const [c, d, y] of ties) {
    if (source.ranks.people[a] < source.ranks.people[c] && source.ranks.codes[b] > source.ranks.codes[d]) cost += x * y;
  }
  check("layout.minimumCrossings", cost, ref.crossings, 0);
}

function compareEna(data: SenaDataset, spec: CheckCase, profile: SenaNumericalRuntime | undefined, ref: EnaReference) {
  const shared = spec.ena === "shared";
  const projectInto = shared ? senaEnaRotationReference(buildSenaEnaManifest(input.datasets[spec.dataset],
    { numericalRuntime: profile, emitRotation: true })) : undefined;
  if (shared) assert(projectInto);
  const manifest = buildSenaEnaManifest(data, { numericalRuntime: profile, emitRotation: true,
    rotation: spec.ena === "mean" ? "mean" : "svd", projectInto: projectInto ?? undefined });
  const out = manifest.outputs;
  assert(out?.rotation && out.rotationVariance, context + " " + manifest.warnings.join(", "));
  assert.deepEqual(out.dimensions, ref.dims, context);
  assert.deepEqual(out.adjacencyKey.map(e => e.name), ref.edges, context);
  const read = (rows: SenaManifestRow[], columns: string[], key = "ENA_UNIT", ids = ref.units) => {
    const records = new Map(rows.map(row => [String(row[key]), row]));
    assert.equal(records.size, rows.length);
    assert.deepEqual([...records.keys()].sort(), [...ids].sort());
    return ids.map(id => columns.map(col => {
      const cell = records.get(id)?.[col];
      assert(typeof cell === "number" && Number.isFinite(cell), context + " " + id + " " + col);
      return cell;
    }));
  };
  const points = read(out.points, ref.dims);
  // Use just one sign per axis, derived from the unit points and applied to
  // rotation loadings, code nodes and centroids as well. No scale or translation.
  const signs = ref.dims.map((_, j) => points.reduce((s, p, i) => s + p[j] * ref.points[i][j], 0) < 0 ? -1 : 1);
  const align = (matrix: Matrix) => matrix.map(row => signs.map((s, j) => s * row[j]));
  const prefix = shared ? "rENA.shared." : spec.ena === "mean" ? "rENA.mean." : "rENA.svd.";
  check(prefix + "counts", read(out.connectionCounts, ref.edges), ref.counts, 0);
  check(prefix + "weights", read(out.lineWeights, ref.edges), ref.weights);
  check(prefix + "centered", read(out.pointsForProjection, ref.edges), ref.centered);
  check(prefix + "center", out.rotation.centerVector, ref.center);
  check(prefix + "rotation", align(out.rotation.matrix), ref.rotation, 1e-7);
  check(prefix + "points", align(points), ref.points, 1e-7);
  if (spec.ena === "svd") {
    assert(ref.spectrum?.length && ref.spectrum.length <= out.rotation.eigenvalues.length);
    const spectrum = ref.spectrum.concat(Array(out.rotation.eigenvalues.length - ref.spectrum.length).fill(0));
    check("rENA.svd.spectrum", out.rotation.eigenvalues, spectrum, 1e-8);
  }
  const variance = ref.dims.map(d => out.rotationVariance![d]);
  if (shared) {
    assert(out.retainedVariance && out.rotation.retainedBasis !== undefined, context);
    assert.equal(out.rotation.retainedBasis === null ? out.adjacencyKey.length : out.rotation.retainedBasis[0].length,
      ref.retained, context + " retained SVD width");
    sharedVariance[context] = { retained: ref.dims.map(d => out.retainedVariance![d]), rENA: ref.variance, full: variance };
  }
  profiles[spec.name] = { rank: ref.nodeRank, condition: ref.nodeCondition, axes: ref.retained, edges: ref.edges.length };
  check(prefix + "packageVariance", shared ? ref.dims.map(d => out.retainedVariance![d]) : variance,
    ref.variance, 1e-8, shared ? direct : scores);
  check("projection.fullBasisVariance", variance, ref.varianceAll, 1e-8);
  const sum = ref.variance[0] + ref.variance[1];
  check(prefix + "displayedVariance", ref.dims.map(d => out.variance[d]), ref.variance.map(x => x / sum), 1e-8);
  const nodes = align(read(out.nodePositions, ref.dims, "code", ref.codes));
  check(prefix + "packageNodes", nodes, ref.nodes, 1e-6, shared ? scores : direct);
  if (!shared) {
    assert(out.jenaRidgeNodePositions);
    check("projection.ridgeNodes", align(read(out.jenaRidgeNodePositions, ref.dims, "code", ref.codes)), ref.ridgeNodes, 1e-6);
  }
  check(prefix + "centroids", align(read(out.centroids, ref.dims, "unit")), ref.centroids, 1e-6);
  const network = new Map(buildSenaEnaNetwork(manifest).edges.map(e => [e.name, e.weight]));
  check(prefix + "network", ref.edges.map(key => network.get(key) ?? 0),
    ref.edges.map((_, j) => ref.weights.reduce((s, p) => s + p[j], 0) / ref.weights.length));
  if (!shared) {
    assert(ref.centroids && ref.pearson && ref.spearman && out.goodnessOfFit, context);
    check(prefix + "pearson", out.goodnessOfFit.map(r => r.pearson), ref.pearson, 1e-7);
    check(prefix + "spearman", out.goodnessOfFit.map(r => r.spearman), ref.spearman, 1e-7);
  }
}

function compareReport(model: SenaModel, ref: NonNullable<Reference["report"]>) {
  for (const iterations of [12, 100]) {
    const v = buildSenaValidation(model, { nullModelIterations: iterations });
    const { permutation: p, bootstrap: b, targetConceptPair: target } = v.nullModels;
    check("report.resampling" + iterations, [target.observedWeight, p.pValueGreaterOrEqual, p.nullMean,
      p.nullLower, p.nullUpper, ...p.samplesPreview, b.mean, b.lower, b.upper, ...b.samplesPreview],
      iterations === 12 ? ref.default : ref.extended);
    if (iterations !== 12) continue;
    const scenarios = [...v.sensitivity.layerWeights.variants, ...v.sensitivity.normalization.variants];
    check("report.sensitivity", scenarios.map(({ fusionLayerTotals: sums, fusionTotalDelta }) =>
      [sums.social, sums.concept, sums.bridge, sums.total, fusionTotalDelta]), ref.sensitivity);
  }
}

function compareInference(model: SenaModel, ref: NonNullable<Reference["inference"]>) {
  const { metrics, iterations, seed } = input.comparison;
  const suite = buildSenaGroupComparisonSuite({ dataset: model.dataset, buildOptions: model.options,
    comparisons: metrics.map(metric => ({ groupA: "A", groupB: "B", metric })), iterations, seed });
  assert.equal(suite.comparisons.length, metrics.length);
  metrics.forEach((metric, i) => {
    const r = suite.comparisons.find(row => row.metric === metric)!;
    const row = ref.statistics[i], p = r.permutation, b = r.bootstrap;
    assert.equal(r.metric, metrics[i]);
    check("inference.meansSD", [r.meanA, r.meanB, r.observedDifference, r.effectSize.pooledStandardDeviation], row.slice(0, 4));
    check("inference.effect", [r.effectSize.cohenD, r.effectSize.hedgesG], row.slice(4, 6), .000050001);
    check("inference.permutation", [p.pTwoSided, p.nullLower, p.nullUpper, ...p.samplesPreview],
      [...row.slice(6, 9), ...row.slice(11, 31)], .000050001);
    check("inference.bootstrap", [b.meanDifferenceLower, b.meanDifferenceUpper, ...b.samplesPreview],
      [...row.slice(9, 11), ...row.slice(31)], .000050001);
    check("inference.holm", r.holmAdjustedP, ref.adjusted[i]);
  });
}

const { result: r, referenceSHA256 } = runR();
assert.deepEqual(Object.keys(r.cases), input.cases.map(c => c.name));
const community: Record<string, number> = {};
const seenSocialMatrices = new Set<string>();
for (const spec of input.cases) {
  const ref = r.cases[spec.name];
  const sourceData = input.datasets[spec.dataset];
  for (const numericalRuntime of [undefined, SENA_DETERMINISTIC_NUMERICAL_RUNTIME]) {
    context = spec.name + "/" + (numericalRuntime ?? "native");
    const opts = { ...spec.options, numericalRuntime };
    const full = buildSenaModel(sourceData, opts);
    const window = full.timeline.find(w => w.label === spec.stage);
    if (spec.stage) assert(window, context);
    const model = window ? buildSenaModel(scopeSenaDatasetToWindow(sourceData, window), opts) : full;
    compareModel(model, ref);
    if (spec.ena) { assert(ref.ena); compareEna(model.dataset, spec, numericalRuntime, ref.ena); }
    if (spec.layout) {
      assert(ref.layout && ref.report);
      compareLayout(model, ref.layout);
      compareReport(model, ref.report);
    }
    if (spec.inference) { assert(ref.inference); compareInference(model, ref.inference); }
  }
  // Collapse repeated settings and repeated variants of the same social matrix.
  const identity = JSON.stringify(ref.raw.S);
  if (!seenSocialMatrices.has(identity)) {
    seenSocialMatrices.add(identity);
    community[spec.name] = ref.igraphExact;
  }
}
assert.equal(r.reliability.length, input.ratings.length);
const nominalAlpha = input.ratings.map((rows, index) => {
  context = "ratings/" + index;
  const ref = r.reliability[index];
  const annotations = rows.flatMap((row, i) => row.map((value, j) => ({
    itemId: "item" + i, coderId: "coder" + j, codeId: "test", value
  })));
  const dashboard = buildSenaReliabilityDashboard(annotations);
  const pair = buildSenaReliabilityDashboard(annotations.filter(row => row.coderId !== "coder2"));
  check("irr.kappa", dashboard.pairwiseCohenKappa.map(p => p.raw.kappa), ref.kappa);
  check("icr.alpha", dashboard.krippendorffAlphaNominalRaw, ref.alpha);
  check("irr.twoCoderAlpha", pair.krippendorffAlphaNominalRaw, ref.pairAlpha);
  const irr = senaIrrNominalAlpha(dashboard);
  check("irr.threeCoderAlpha", irr, ref.irrAlpha, 1e-10, direct);
  check("irr.disagreements", dashboard.disagreementCount, ref.disagreements, 0);
  return { items: rows.length, coders: dashboard.coderCount, canonical: dashboard.krippendorffAlphaNominalRaw,
    icrReference: ref.alpha, irr, irrReference: ref.irrAlpha };
});

const versions = { ...r.versions, node: process.version, ...Object.fromEntries(["jena-js", "sna.js"].map(name =>
  [name, JSON.parse(readFileSync("node_modules/" + name + "/package.json", "utf8")).version])) };
const totals = { cases: input.cases.length, runtimeProfiles: 2, enaCases: input.cases.filter(c => c.ena).length,
  metrics: Object.keys(scores).length, cells: Object.values(scores).reduce((s, v) => s + v.cells, 0),
  failed: Object.values(scores).reduce((s, v) => s + v.failed, 0) };
const additional = { cells: Object.values(direct).reduce((s, v) => s + v.cells, 0),
  failed: Object.values(direct).reduce((s, v) => s + v.failed, 0) };
const aggregate = { cells: totals.cells + additional.cells, failed: totals.failed + additional.failed };
const report = { versions, inputSHA256: createHash("sha256").update(source).digest("hex"), referenceSHA256,
  aggregate, matchedDefinitions: totals, additionalPackageComparisons: additional,
  numericalPackageParity: aggregate.failed === 0,
  // The original all-output flag also requires identical stochastic partitions.
  directPackageParity: aggregate.failed === 0 && Object.values(community).every(n => n === 32),
  igraph: { runsPerGraph: 32, runs: Object.keys(community).length * 32,
    exact: Object.values(community).reduce((a, b) => a + b, 0), exactPartitions: community },
  profiles, sharedVariance, nominalAlpha, scores, direct, failures };
mkdirSync(output, { recursive: true });
writeFileSync(output + "/r-comparison.json", JSON.stringify(report, null, 2) + "\n");
console.log(versions, { aggregate, matchedDefinitions: totals, numericalPackageParity: report.numericalPackageParity });
console.log("Stochastic igraph partitions (separate from numeric tolerances)", report.igraph.exact, "/", report.igraph.runs);
console.log("Additional direct package comparisons (also recorded in the report)", additional, direct);
if (totals.failed || (process.argv.includes("--strict") && additional.failed)) {
  console.error("Out-of-tolerance metrics", Object.entries({ ...scores, ...direct }).filter(([, x]) => x.failed));
  process.exitCode = 1;
}
