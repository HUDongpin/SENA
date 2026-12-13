import { describe, expect, it } from "vitest";
import { buildSenaEnaManifest } from "../ena-manifest";
import { importSenaEnterpriseFiles } from "../import-adapters";
import { buildSenaModel } from "../model";
import { buildSenaRuntimeConsistencyAudit } from "../runtime-consistency";
import { buildSenaSnaManifest } from "../sna-manifest";
import { buildSenaCodePairId, senaCodePairMembers } from "../code-pair";
import { buildSenaStanzaWindowId } from "../stanza-window";
import { buildSenaJenaConceptPairHandoffRows } from "../jena-handoff";
import { buildConceptPairContributionMap } from "../visual-encoding";
import { buildSenaProjectSnapshot, importSenaProjectSnapshot } from "../snapshot";
import type { SenaDataset } from "../types";

function separateWindowsDataset(first: [string, string], second: [string, string]): SenaDataset {
  const rows = [first, second].map(([unitId, stanzaId], index) => ({
    id: `u${index + 1}`,
    personId: `p${index + 1}`,
    unitId,
    stanzaId,
    stage: "Teach",
    turnIndex: index + 1,
    text: `Synthetic separate window ${index + 1}.`
  }));
  return {
    people: [
      { id: "p1", label: "P1", role: "Participant", group: "A" },
      { id: "p2", label: "P2", role: "Participant", group: "B" }
    ],
    interactions: [],
    utterances: rows,
    coded_segments: rows.map(({ id, ...row }, index) => ({
      ...row,
      segmentId: `s${index + 1}`,
      utteranceId: id,
      codes: [`c${index + 1}`]
    })),
    codebook: [
      { id: "c1", label: "C1", family: "Synthetic", description: "First code.", color: "#2563eb" },
      { id: "c2", label: "C2", family: "Synthetic", description: "Second code.", color: "#a855f7" }
    ]
  };
}

function uploadLike(name: string, content: string) {
  const bytes = new TextEncoder().encode(content);
  return {
    name,
    text: async () => content,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  };
}

describe("SENA source identity boundaries", () => {
  it("keeps delimiter-bearing code pairs distinct in G, labels and brokerage", () => {
    const dataset = separateWindowsDataset(["lesson", "one"], ["lesson", "two"]);
    const codeIds = ["a|b", "c", "a", "b|c", "a%7Cb"];
    dataset.codebook = codeIds.map((id) => ({
      id, label: `Label ${id}`, family: "Synthetic", description: id, color: "#2563eb"
    }));
    dataset.coded_segments[0].codes = ["a|b", "c"];
    dataset.coded_segments[1].codes = ["a", "b|c"];
    const model = buildSenaModel(dataset);
    const pairs = model.matrices.G.pairs;
    const first = pairs.findIndex((pair) => pair.codeA === "a|b" && pair.codeB === "c");
    const second = pairs.findIndex((pair) => pair.codeA === "a" && pair.codeB === "b|c");
    expect(new Set(model.matrices.G.pairIds).size).toBe(pairs.length);
    expect(model.matrices.G.raw[0][first]).toBe(1);
    expect(model.matrices.G.raw[0][second]).toBe(0);
    expect(model.matrices.G.raw[1][first]).toBe(0);
    expect(model.matrices.G.raw[1][second]).toBe(1);
    const people = model.nodes.filter((node) => node.kind === "person");
    expect(people[0].metrics.topPairs?.[0].label).toBe("Label a|b + Label c");
    expect(people[1].metrics.topPairs?.[0].label).toBe("Label a + Label b|c");
    expect(people[0].metrics.conceptBrokerage).toBeGreaterThan(0);
    expect(people[1].metrics.conceptBrokerage).toBeGreaterThan(0);
    expect(senaCodePairMembers(buildSenaCodePairId("a%7Cb", "c"))).toEqual(["a%7Cb", "c"]);
    expect(buildConceptPairContributionMap(model).size).toBe(pairs.length);
    const handoff = buildSenaJenaConceptPairHandoffRows(model, buildSenaEnaManifest(dataset));
    expect(new Set(handoff.map((pair) => pair.id)).size).toBe(pairs.length);
    const snapshot = buildSenaProjectSnapshot(model, { generatedAt: "2026-10-01T00:00:00.000Z" });
    expect(() => importSenaProjectSnapshot(JSON.stringify(snapshot))).not.toThrow();
  });

  it.each([
    [["a::b", "c"], ["a", "b::c"]],
    [["a:b", "c"], ["a%3Ab", "c"]]
  ] as Array<[[string, string], [string, string]]>)(
    "keeps distinct unit/stanza tuples out of each other's W/G/Y windows (%j, %j)",
    (first, second) => {
      const dataset = separateWindowsDataset(first, second);
      const model = buildSenaModel(dataset);

      expect(model.matrices.W.raw).toEqual([[0, 0], [0, 0]]);
      expect(model.matrices.G.raw).toEqual([[0], [0]]);
      expect(model.matrices.Y.windowIds).toHaveLength(2);
      expect(new Set(model.matrices.Y.windowIds).size).toBe(2);
      expect(model.matrices.Y.raw).toEqual([[1, 0], [0, 1]]);
      expect(model.temporal.windows[0].rawConceptConnectivity).toBe(0);
      expect(model.edges.filter((edge) => edge.layer === "concept")).toEqual([]);
      expect(model.operatorDiagnostics.attribution.participation.columnCount).toBe(2);

      const ena = buildSenaEnaManifest(dataset);
      expect(ena.datasetCounts.conversations).toBe(2);
      const audit = buildSenaRuntimeConsistencyAudit({
        model,
        enaManifest: ena,
        snaManifest: buildSenaSnaManifest(model)
      });
      expect(audit.items.find((item) => item.id === "jena-dataset-counts")?.status).toBe("pass");
    }
  );

  it("retains ordinary stanza identifiers and same-window co-occurrence", () => {
    const dataset = separateWindowsDataset(["unit-a", "stanza-1"], ["unit-a", "stanza-1"]);
    const model = buildSenaModel(dataset);
    expect(model.matrices.Y.windowIds).toEqual(["unit-a::stanza-1"]);
    expect(model.matrices.W.raw).toEqual([[0, 1], [1, 0]]);
    expect(model.matrices.G.raw).toEqual([[1], [1]]);
  });

  it("preserves pre-fix literal percent IDs and reversible exceptional strings", () => {
    expect(buildSenaCodePairId("a", "b%7C")).toBe("a|b%7C");
    expect(senaCodePairMembers("a|b%7C")).toEqual(["a", "b%7C"]);
    expect(buildSenaStanzaWindowId("unit%3A", "stanza%25")).toBe("unit%3A::stanza%25");
    expect(buildSenaStanzaWindowId("unit:1", "stanza:2")).toBe("unit:1::stanza:2");
    expect(senaCodePairMembers(buildSenaCodePairId("a|b", "c\\u007c"))).toEqual(["a|b", "c\\u007c"]);
    const dataset = separateWindowsDataset(["unit%", "one%3A"], ["unit%", "two%25"]);
    dataset.codebook[1].id = "b%7C";
    dataset.coded_segments[1].codes = ["b%7C"];
    const model = buildSenaModel(dataset);
    expect(model.matrices.G.pairIds).toEqual(["b%7C|c1"]);
    const snapshot = buildSenaProjectSnapshot(model, { generatedAt: "2026-10-01T00:00:00.000Z" });
    expect(() => importSenaProjectSnapshot(JSON.stringify(snapshot))).not.toThrow();
  });

  it("does not publish computed jENA evidence when pair column names collide", () => {
    const dataset = separateWindowsDataset(["lesson", "one"], ["lesson", "two"]);
    const ids = ["a & b", "c", "a", "b & c"];
    dataset.codebook = ids.map((id) => ({ id, label: id, family: "Synthetic", description: id, color: "#2563eb" }));
    dataset.coded_segments[0].codes = ["a & b", "c"];
    dataset.coded_segments[1].codes = ["a", "c"];
    const manifest = buildSenaEnaManifest(dataset);
    expect(manifest.status).toBe("skipped");
    expect(manifest.outputs).toBeUndefined();
    expect(manifest.warnings.join(" ")).toMatch(/ambiguous.*column/i);
  });

  it("does not let a code column overwrite jENA actor metadata", () => {
    const dataset = separateWindowsDataset(["lesson", "one"], ["lesson", "two"]);
    dataset.codebook[0].id = "personId";
    dataset.coded_segments.forEach((segment) => { segment.codes = ["personId", "c2"]; });
    const manifest = buildSenaEnaManifest(dataset);
    expect(manifest.status).toBe("skipped");
    expect(manifest.outputs).toBeUndefined();
    expect(manifest.warnings.join(" ")).toMatch(/reserved.*column/i);
  });

  it.each([
    ["one.txt", "two.md"],
    ["lesson.txt", "lesson.txt"],
    ["one.srt", "two.vtt"]
  ])("keeps all people and evidence when combining transcript sources %s and %s", async (firstName, secondName) => {
    const transcriptContent = (name: string, lines: string[]) => /\.(srt|vtt)$/.test(name)
      ? lines.map((line, index) => `${index + 1}\n00:00:0${index + 1},000 --> 00:00:0${index + 2},000\n${line}`).join("\n\n")
      : lines.join("\n");
    const result = await importSenaEnterpriseFiles([
      uploadLike(firstName, transcriptContent(firstName, ["Ada: First #Question.", "Ben: First #Evidence."])),
      uploadLike(secondName, transcriptContent(secondName, ["Carla: Second #Claim.", "Dan: Second #Reflection."]))
    ]);
    const dataset = result.dataset;
    expect(dataset.people.map((person) => person.label)).toEqual(["Ada", "Ben", "Carla", "Dan"]);
    expect(dataset.utterances.map((row) => row.text)).toEqual([
      "First #Question.", "First #Evidence.", "Second #Claim.", "Second #Reflection."
    ]);
    expect(dataset.coded_segments).toHaveLength(4);
    expect(new Set(dataset.people.map((row) => row.id)).size).toBe(4);
    expect(new Set(dataset.utterances.map((row) => row.id)).size).toBe(4);
    expect(new Set(dataset.coded_segments.map((row) => row.segmentId)).size).toBe(4);
    const labels = new Map(dataset.people.map((person) => [person.id, person.label]));
    expect(dataset.interactions.map((tie) => [labels.get(tie.source), labels.get(tie.target)])).toEqual([
      ["Ada", "Ben"], ["Carla", "Dan"]
    ]);
    expect(new Set(dataset.coded_segments.map((row) => row.unitId)).size).toBe(2);
    expect(result.cleaningManifest.summary.duplicateRowCount).toBe(0);

    const model = buildSenaModel(dataset);
    expect(model.matrices.B.raw).toEqual([
      [1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]
    ]);
    expect(model.matrices.W.raw[0][2]).toBe(0);
    expect(model.matrices.W.raw[2][3]).toBe(1);
  });

  it("preserves historical generated IDs for a single transcript", async () => {
    const { dataset } = await importSenaEnterpriseFiles([
      uploadLike("one.txt", "Ada: A standalone #Question.")
    ]);
    expect(dataset.people[0].id).toBe("p-1");
    expect(dataset.utterances[0].id).toBe("u-1");
    expect(dataset.coded_segments[0].segmentId).toBe("cs-1");
    expect(dataset.coded_segments[0].unitId).toBe("one-txt");
  });

  it("keeps generated transcript actors separate from a sibling declared roster", async () => {
    const { dataset } = await importSenaEnterpriseFiles([
      uploadLike("people.csv", "person_id,name,role,group\np-1,Declared actor,Participant,Declared"),
      uploadLike("one.txt", "Ada: A synthetic #Question.")
    ]);
    expect(dataset.people.map((person) => person.label)).toEqual(["Declared actor", "Ada"]);
    const author = dataset.people.find((person) => person.id === dataset.utterances[0].personId);
    expect(author?.label).toBe("Ada");
    expect(dataset.coded_segments[0].personId).toBe(author?.id);
  });

  it("does not infer shared identity from matching speaker labels in independent sources", async () => {
    const { dataset } = await importSenaEnterpriseFiles([
      uploadLike("one.txt", "Ada: First #Question."),
      uploadLike("two.txt", "Ada: Second #Evidence.")
    ]);
    expect(dataset.people.map((person) => person.label)).toEqual(["Ada", "Ada"]);
    expect(dataset.people[0].id).not.toBe(dataset.people[1].id);
    expect(dataset.utterances.map((row) => row.personId)).toEqual(dataset.people.map((person) => person.id));
  });
});
