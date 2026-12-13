import { describe, expect, it } from "vitest";
import { buildPlotSource, layers, buildShowcaseSource, type PlotSource } from "@/components/sena/four-views/data";
import { showcase } from "@/components/sena/four-views/showcase";
import {
  allLayers, defaultCamera, describe as describeMark, displayFor, highlights,
  lineWidth, markVisible, viewFromHash, views
} from "@/components/sena/four-views/display";
import { viewStats } from "@/components/sena/four-views/Details";
import { enaPlane, geometry, measureLabels, poseFor, projectScene } from "@/components/sena/four-views/projection";
import { bandRanks, personLayout, type Point } from "@/components/sena/four-views/layout";
import humanAI from "@/public/sena-examples/sena-human-ai-contract.json";
import { lessonStudySenaContract } from "../pilot-assets";
import { buildSenaModel } from "../model";
import { importSenaJsonContract } from "../import";
import { SENA_DETERMINISTIC_NUMERICAL_RUNTIME } from "../runtime-constants";

const source = buildShowcaseSource(showcase);
const full = source.scope(0);
const counts = (data: PlotSource, index: number, threshold: number) => {
  const state = displayFor(data, data.scope(index), "fusion", threshold, allLayers);
  return layers.map(layer => state[layer].drawn);
};

describe("Four Views manual", () => {
  it.each([
    [0, [45, 36, 88]], [0.16, [28, 34, 83]], [0.3, [14, 31, 56]], [0.4, [11, 23, 38]], [0.5, [8, 15, 27]]
  ] as const)("matches the manual at threshold %s", (threshold, expected) => {
    expect(counts(source, 0, threshold)).toEqual(expected);
  });

  it("keeps whole-corpus cuts and widths across stages and fits each ENA scope separately", () => {
    expect(source.max).toEqual({ S: 14, W: 21, B: 11 });
    expect(source.labels).toEqual(["Full conversation", "Plan", "Teach", "Reflect"]);
    expect([1, 2, 3].map(i => counts(source, i, 0.16))).toEqual([[9, 15, 33], [9, 8, 31], [7, 18, 37]]);
    expect(layers.map(l => displayFor(source, source.scope(1), "fusion", 0.16, allLayers)[l].minimum)).toEqual([3, 4, 2]);
    expect(source.scope(1).ena.variance).toEqual([0.37366, 0.216936]);
    expect(lineWidth("W", 8, source.max.W)).toBe(2 * lineWidth("W", 4, source.max.W));
    expect(lineWidth("W", 1, source.max.W)).toBe(0.9);
  });

  it("keeps unfiltered person, code and reverse-tie facts available", () => {
    const person = describeMark(source, full, { type: "P", index: 0 });
    expect(person.rows[0]).toEqual(["Social strength", "56", "sends 26 · receives 30"]);
    expect(person.lists?.[0].items).toEqual([["Question", "11"], ["Evidence", "8"], ["Coordination", "7"]]);
    const code = describeMark(source, full, { type: "C", index: 7 });
    expect(code.rows[1][1]).toBe(106);
    expect(code.lists?.[0].items[0]).toEqual(["Evidence", 21]);
    const tie = describeMark(source, full, { type: "S", index: full.S.findIndex(([a, b]) => a === 2 && b === 0) });
    expect(tie.rows.map(row => row[1])).toEqual(["14", "6"]);
  });

  it("isolates layers, preserving the Fusion switches, and limits focus to drawn edges", () => {
    const hidden = { ...allLayers, B: false };
    const fusion = displayFor(source, full, "fusion", 0.16, hidden);
    const between = displayFor(source, full, "between", 0.16, hidden);
    expect(fusion.B.drawn).toBe(0);
    expect(between.B.drawn).toBe(83);
    expect(between.S.drawn + between.W.drawn).toBe(0);
    const active = { type: "P", index: 0 } as const;
    expect(highlights(active, full, fusion).C.size).toBe(0);
    expect(highlights(active, full, between).C.size).toBe(9);
    expect(markVisible({ type: "B", index: 0 }, full, "fusion", fusion)).toBe(false);
    expect(viewFromHash("#view=between")).toBe("between");
    expect(viewFromHash("#view=constructor")).toBeUndefined();
  });

  it("uses fixed person positions and band ranks in every scope", () => {
    const scene = (index: number, view: "sna" | "between") => {
      const sc = source.scope(index);
      const g = geometry(source, sc, enaPlane(sc), 1034, 945, measureLabels(null));
      return projectScene(source, sc, g, poseFor(view, g, defaultCamera, displayFor(source, sc, view, 0.16, allLayers)));
    };
    const people = scene(0, "sna").people.map(p => p.p);
    const order = (points: {p: Point}[]) => points.map((_, i) => i).sort((i, j) => points[i].p[0] - points[j].p[0]);
    for (let i = 0; i < 4; i++) {
      expect(scene(i, "sna").people.map(p => p.p)).toEqual(people);
      expect(order(scene(i, "between").codes)).toEqual([7, 0, 2, 3, 5, 8, 6, 1, 4]);
    }
  });
});

describe("Four views with workspace data", () => {
  it("recomputes the human–AI example directly from its five tables", () => {
    const dataset = importSenaJsonContract(humanAI).dataset;
    const model = buildSenaModel(dataset);
    const data = buildPlotSource(model);
    expect(data.labels).toEqual(["Full conversation", "Explore", "Analyze", "Conclude"]);
    expect(data.max).toEqual({ S: 14, W: 32, B: 38 });
    expect(data.labels.map((_, i) => counts(data, i, 0))).toEqual([[49, 27, 54], [32, 21, 31], [35, 21, 36], [37, 20, 33]]);
    const full = data.scope(0);
    expect(full.ena.variance[0]).toBeCloseTo(0.542948, 5);
    expect(full.ena.variance[1]).toBeCloseTo(0.157545, 5);
    expect(full.ena.units).toBe(9);
    expect(full.ena.points.every(Boolean)).toBe(true);
    expect(full.segments).toBe(228);
    expect(data.people[0].xy[0]).toBeCloseTo(-0.4601, 4);
    expect(data.people.map(p => Number(p.xy[1].toFixed(4)))).toEqual([
      -0.2689, 0.3986, 0.195, -0.0367, -0.4639, 0.4294, 0.1567, -0.3634, -0.0468
    ]);
    expect(data.scope(1).codes[7].segments).toBe(0);
    for (const [a, b, weight] of full.S) expect(model.matrices.S.raw[a][b]).toBe(weight);
    for (const [a, b, weight] of full.W) expect(model.matrices.W.raw[a][b]).toBe(weight);
    for (const [a, b, weight] of full.B) expect(model.matrices.B_PC.raw[a][b]).toBe(weight);
  });

  it("does not fold independent code-to-person targets into B or scale raw lines by fusion coefficients", () => {
    const data = structuredClone(lessonStudySenaContract);
    data.coded_segments[0].targetPersonIds = [data.people[1].id];
    const model = buildSenaModel(data, { alpha: 0, beta: 0, gamma: 0, numericalRuntime: SENA_DETERMINISTIC_NUMERICAL_RUNTIME });
    const plot = buildPlotSource(model);
    const scope = plot.scope(0);
    expect(scope.independentCP).toBe(true);
    expect(model.edges.some(e => e.edgeType === "CP")).toBe(true);
    expect(scope.B.length).toBe(model.edges.filter(e => e.edgeType === "PC").length);
    expect(plot.max).toEqual({ S: 7, W: 3, B: 3 });
    expect(plot.scope(2).turns).toEqual([model.timeline[1].startTurn, model.timeline[1].endTurn]);
  });

  it("supports fractional weights and a zero threshold without hiding positive ties", () => {
    const data = structuredClone(lessonStudySenaContract);
    data.interactions = [{ ...data.interactions[0], weight: 0.25 }, { ...data.interactions[0], weight: 1.5, source: data.interactions[0].target, target: data.interactions[0].source }];
    const plot = buildPlotSource(buildSenaModel(data));
    expect(counts(plot, 0, 0)[0]).toBe(2);
    expect(counts(plot, 0, 0.16)[0]).toBe(2);
    expect(counts(plot, 0, 0.2)[0]).toBe(1);
  });

  it("handles isolates, a skipped projection, empty ties and single-item bands", () => {
    const data = { people: lessonStudySenaContract.people.slice(0, 1), codebook: lessonStudySenaContract.codebook.slice(0, 1),
      interactions: [], utterances: [], coded_segments: [] };
    const plot = buildPlotSource(buildSenaModel(data));
    const scope = plot.scope(0);
    const plane = enaPlane(scope);
    expect(plane.available).toBe(false);
    expect(plane.x).toEqual([]);
    expect(plane.units).toEqual([null]);
    expect(viewStats({ view: "between", source: plot, scope, plane })[1][1]).toBe("—");
    const g = geometry(plot, scope, plane, 360, 844, measureLabels(null));
    for (const view of views) {
      const projected = projectScene(plot, scope, g, poseFor(view, g, defaultCamera, displayFor(plot, scope, view, 0.16, allLayers)));
      expect([...projected.people, ...projected.codes].every(n => n.p.every(Number.isFinite) && Number.isFinite(n.r))).toBe(true);
    }
    const positions = personLayout([[0, 1, 0], [0, 0, 0], [0, 0, 0]], [], []);
    expect(positions.flat().every(Number.isFinite)).toBe(true);
    expect(new Set(bandRanks(positions, 20, []).codes).size).toBe(20);
  });
});
