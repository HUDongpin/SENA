import type { SenaManifestRow, SenaModel } from "@/lib/sena/types";
import { buildSenaEnaManifest, buildSenaModel, scopeSenaDatasetToWindow } from "../workspace/analysis-runtime";
import { bandRanks, personLayout, type Point, type Tie } from "./layout";

export const layers = ["S", "W", "B"] as const;
export type Layer = typeof layers[number];
export type PlotPerson = { id: string; label: string; initials: string; group: string; role: string; xy: Point };
export type PlotCode = { id: string; label: string; family: string };

export type Scope = Record<Layer, Tie[]> & {
  label: string;
  turns: [number, number] | null;
  segments: number;
  interactions: number;
  people: { strength: number; segments: number }[];
  codes: { segments: number }[];
  social: { density: number; reciprocity: number; communityCount: number };
  independentCP?: boolean;
  ena: {
    dims: string[];
    variance: (number | null)[];
    nodes: (Point | null)[];
    points: (Point | null)[];
    engine: string;
    units: number;
    conversations: number;
  };
};

export type PlotSource = {
  people: PlotPerson[];
  codes: PlotCode[];
  labels: string[];
  scope: (index: number) => Scope;
  max: Record<Layer, number>;
  maxStrength: number;
  maxSegments: number;
  teams: string[];
  ranks: ReturnType<typeof bandRanks>;
  dataset: string;
  sourceSha256?: string;
  directed: boolean;
  confidence: boolean;
  disconnected: boolean;
};

function prepare(source: Omit<PlotSource, "max" | "maxStrength" | "maxSegments" | "teams" | "ranks">): PlotSource {
  const full = source.scope(0);
  const max = (layer: Layer) => full[layer].reduce((m, tie) => Math.max(m, tie[2]), 0);
  return {
    ...source,
    max: { S: max("S"), W: max("W"), B: max("B") },
    maxStrength: full.people.reduce((m, p) => Math.max(m, p.strength), 0),
    maxSegments: full.codes.reduce((m, c) => Math.max(m, c.segments), 0),
    teams: [...new Set(source.people.map(person => person.group))],
    ranks: bandRanks(source.people.map(person => person.xy), source.codes.length, full.B)
  };
}

// The handoff includes a computed example, not the five source tables for it.
// Keep this display-only snapshot out of the project's editable data and exports.
export type Showcase = { dataset: string; sourceSha256: string; people: PlotPerson[]; codes: PlotCode[]; scopes: Scope[] };
export function buildShowcaseSource(showcase: Showcase) {
  return prepare({
    people: showcase.people,
    codes: showcase.codes,
    labels: showcase.scopes.map(s => s.label),
    scope: index => showcase.scopes[index],
    dataset: showcase.dataset,
    sourceSha256: showcase.sourceSha256,
    directed: true,
    confidence: false,
    disconnected: false
  });
}

function turnRange(model: SenaModel): Scope["turns"] {
  let lo = Infinity, hi = -Infinity;
  for (const rows of [model.dataset.coded_segments, model.utterances, model.dataset.interactions]) {
    for (const row of rows) {
      if (row.turnIndex === undefined) continue;
      lo = Math.min(lo, row.turnIndex);
      hi = Math.max(hi, row.turnIndex);
    }
  }
  return Number.isFinite(lo) ? [lo, hi] : null;
}

function readScope(model: SenaModel, label: string): Scope {
  const { dataset, options, people, codes } = model;
  const { outputs, datasetCounts, engine, engineVersion } = buildSenaEnaManifest(dataset, {
    numericalRuntime: options.numericalRuntime
  });
  const dims = outputs?.dimensions.slice(0, 2) ?? [];
  const xy = (row?: SenaManifestRow): Point | null => {
    if (!row || dims.length < 2) return null;
    const x = row[dims[0]], y = row[dims[1]];
    return typeof x === "number" && Number.isFinite(x) && typeof y === "number" && Number.isFinite(y)
      ? [x, y] : null;
  };
  const byCode = new Map(outputs?.nodePositions.map(row => [String(row.code), xy(row)]));
  const byPerson = new Map(outputs?.points.map(row => [String(row.ENA_UNIT), xy(row)]));
  const persons = new Map(people.map(({ id }, i) => [id, i]));
  const concepts = new Map(codes.map(({ id }, i) => [id, i]));
  const personCounts = people.map(() => 0);
  const codeCounts = codes.map(() => 0);
  for (const segment of dataset.coded_segments) {
    const index = persons.get(segment.personId);
    if (index !== undefined) personCounts[index]++;
    for (const id of new Set(segment.codes)) {
      const c = concepts.get(id);
      if (c !== undefined) codeCounts[c]++;
    }
  }
  // The B relation in the four views is person-to-code. Independent CP
  // evidence is a separate matrix and must never be counted as a second PC.
  const edges: Record<Layer, Tie[]> = { S: [], W: [], B: [] };
  for (const edge of model.edges) {
    if (edge.edgeType === "CP") continue;
    const layer = edge.edgeType === "PP" ? "S" : edge.edgeType === "CC" ? "W" : "B";
    const a = (layer === "W" ? concepts : persons).get(edge.source);
    const b = (layer === "S" ? persons : concepts).get(edge.target);
    if (a !== undefined && b !== undefined) edges[layer].push([a, b, edge.weight]);
  }
  const strength = new Map(model.socialReport.actors.map(p => [p.id, p.strength]));
  const { density, reciprocity, communityCount } = model.socialReport.graph;
  return {
    ...edges, label, turns: turnRange(model),
    segments: dataset.coded_segments.length,
    interactions: dataset.interactions.length,
    people: people.map((p, i) => ({ strength: strength.get(p.id) ?? 0, segments: personCounts[i] })),
    codes: codeCounts.map(segments => ({ segments })),
    social: { density, reciprocity, communityCount },
    independentCP: model.operatorDiagnostics.direction.independentBridgeMatrices,
    ena: {
      dims,
      // Use shares of the full rotation, not variance renormalised over two axes.
      variance: dims.map(dim => outputs?.rotationVariance?.[dim] ?? null),
      nodes: codes.map(code => byCode.get(code.id) ?? null),
      points: people.map(person => byPerson.get(person.id) ?? null),
      engine: engine + " " + engineVersion,
      units: datasetCounts.units,
      conversations: datasetCounts.conversations
    }
  };
}

/** The source model covers the full conversation, even when Studio is on a single window. */
export function buildPlotSource(model: SenaModel): PlotSource {
  const full = readScope(model, "Full conversation");
  // Match the handoff's four-decimal anchors for the rigid social pose only.
  // The jENA plane, variance, raw ties and analytical model retain full precision.
  const anchors = full.ena.nodes.map((p): Point | null =>
    p && [Number(p[0].toFixed(4)), Number(p[1].toFixed(4))]);
  const positions = personLayout(model.matrices.S.raw, full.B, anchors);
  return prepare({
    people: model.people.map((person, i) => ({
      ...person,
      initials: person.initials || Array.from(person.label).slice(0, 2).join("").toUpperCase(),
      group: person.group || "Ungrouped",
      xy: positions[i]
    })),
    codes: model.codes,
    labels: [full.label, ...model.timeline.map(window => window.label)],
    // Fit jENA for the requested scope only. A moving-window project can have
    // hundreds of windows and no one needs every projection on the first paint.
    scope(index) {
      const window = model.timeline[index - 1];
      if (!window) return full;
      const data = scopeSenaDatasetToWindow(model.dataset, window);
      return readScope(buildSenaModel(data, model.options), window.label);
    },
    dataset: model.dataset.metadata?.datasetVersion || "Current workspace dataset",
    directed: !model.options.undirectedSocial,
    confidence: model.options.bridgeWeightRule === "confidence",
    disconnected: model.socialReport.graph.componentCount > 1
  });
}
