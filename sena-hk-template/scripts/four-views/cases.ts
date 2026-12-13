import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { importSenaJsonContract } from "../../lib/sena/import";
import { lessonStudySenaContract } from "../../lib/sena/pilot-assets";
import { SENA_GROUP_COMPARISON_METRICS } from "../../lib/sena/analytical-input-validation";
import type { SenaBuildOptions, SenaDataset, SenaNormalization } from "../../lib/sena/types";
import { randomStream } from "./random";
import { generateTeachers } from "./teacher-design";
import { simulate } from "./simulate";

function example(id: string): SenaDataset {
  const raw = JSON.parse(readFileSync("public/sena-examples/sena-" + id + "-contract.json", "utf8"));
  const { dataset } = importSenaJsonContract(raw);
  for (const key of ["people", "interactions", "utterances", "coded_segments", "codebook"] as const) {
    assert.deepEqual(dataset[key], raw[key], id + "/" + key + " changed on import");
  }
  return dataset;
}

export type CheckCase = {
  name: string;
  dataset: string;
  options: Partial<SenaBuildOptions>;
  stage?: string;
  layout?: boolean;
  ena?: "svd" | "mean" | "shared";
  inference?: boolean;
};

export function inputs() {
  const design = { within: .6, between: .24, topic: .72 };
  const cases: CheckCase[] = [];
  const datasets: Record<string, SenaDataset> = {
    teachers: example("showcase"), ai: example("human-ai"), lesson: lessonStudySenaContract
  };
  const add = (dataset: string, title: string, options: CheckCase["options"] = {}, flags: Partial<CheckCase> = {}) => {
    cases.push({ name: dataset + "/" + title, dataset, options: {
      alpha: 1, beta: 1, gamma: 1, normalization: "max", undirectedSocial: false, bridgeWeightRule: "count",
      temporal: { mode: "stage" }, ...options
    }, ...flags });
  };
  for (const id of ["teachers", "ai", "lesson"]) {
    add(id, "full", {}, { layout: true, ena: "svd" });
    for (const stage of new Set(datasets[id].coded_segments.map(z => z.stage))) {
      add(id, stage, {}, { stage, ena: id === "lesson" ? undefined : "svd" });
    }
  }
  datasets.teacherStress = generateTeachers("unconstrained");
  add("teacherStress", "Reflect", {}, { stage: "Reflect", ena: "svd" });
  for (let i = 0; i < 12; i++) {
    const id = "random-" + i;
    const { data } = simulate(50001 + i, design, 10 + 2 * (i % 4), 6 + 3 * (i % 3));
    datasets[id] = data;
    add(id, "full", { undirectedSocial: i % 2 === 1 }, { ena: "svd", layout: i < 2, inference: i === 0 });
    if (i < 3) add(id, "mean", {}, { ena: "mean" });
    if (i < 4) add(id, "shared", {}, { ena: "shared", stage: "Teach" });
  }
  const weighted = structuredClone(datasets["random-0"]);
  weighted.interactions = weighted.interactions.flatMap((r, i) =>
    i % 3 ? [{ ...r, weight: .25 + i % 4 }] : [{ ...r, weight: .25 }, { ...r, weight: 1.5 }]);
  weighted.coded_segments.forEach((z, i) => { z.confidence = [1, .25, .5, .75][i % 4]; });
  const targeted = structuredClone(weighted);
  targeted.coded_segments.forEach((z, i) => {
    if (i % 4 === 1) z.targetPersonIds = [targeted.people[i % 10].id, targeted.people[(i + 1) % 10].id];
  });
  datasets.weighted = weighted;
  datasets.targeted = targeted;
  const settings = [[1, 1, 1], [0, 1, 1], [1, 0, 1], [1, 1, 0], [0, 0, 1], [0, 0, 0], [.25, 2, 1.5]];
  const rules: SenaNormalization[] = ["max", "frobenius", "log1p-max", "log-max", "none"];
  for (const id of ["weighted", "targeted"]) {
    for (const undirectedSocial of [false, true]) for (const normalization of rules) {
      for (const bridgeWeightRule of ["count", "confidence"] as const) {
        for (const [i, [alpha, beta, gamma]] of settings.entries()) {
          const anchor = !undirectedSocial && normalization === "max" && i === 0 && bridgeWeightRule === "confidence";
          add(id, [undirectedSocial ? "graph" : "digraph", normalization, bridgeWeightRule, i].join("-"), {
            alpha, beta, gamma, normalization, undirectedSocial, bridgeWeightRule
          }, { ena: anchor ? "svd" : undefined, layout: anchor });
        }
      }
    }
  }
  add("targeted", "moving", { temporal: { mode: "moving-window", movingWindowSize: 13, movingWindowStep: 7 } });
  add("weighted", "turn", { temporal: { mode: "turn-window", turnWindowRadius: 3 } });
  datasets.isolates = structuredClone(weighted);
  datasets.isolates.interactions = weighted.interactions.filter(r =>
    Math.max(Number(r.source.slice(1)), Number(r.target.slice(1))) <= 7);
  add("isolates", "directed", {}, { layout: true });
  add("isolates", "undirected", { undirectedSocial: true });
  const wide = structuredClone(datasets["random-1"]);
  const more = Array.from({ length: 9 }, (_, i) => ({ ...wide.codebook[0], id: "C" + (7 + i), label: "Code " + (7 + i) }));
  wide.codebook.push(...more);
  wide.coded_segments.forEach((z, i) => z.codes.push(more[i % more.length].id));
  datasets.wide = wide;
  add("wide", "barycentre", {}, { layout: true });
  datasets.emptySocial = { ...weighted, interactions: [] };
  add("emptySocial", "full");
  const comparison = { metrics: [...SENA_GROUP_COMPARISON_METRICS], iterations: 999, seed: 14123 };
  const random = randomStream(63107);
  const ratings = [.03, .18, .42].map(error => Array.from({ length: 120 }, () => {
    const truth = random() < .35;
    return Array.from({ length: 3 }, () => random() < error ? !truth : truth);
  }));
  return { cases, datasets, ratings, comparison };
}
