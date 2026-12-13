// Reproducible simulation conditional on published margins. No projection, G matrix,
// social coordinates, normalized matrix or fitted coefficient is an input.
import { createHash } from "node:crypto";
import { strict as assert } from "node:assert";
import { showcase } from "../../components/sena/four-views/showcase";
import type { SenaDataset } from "../../lib/sena/types";
import { randomStream, shuffle } from "./random";

// One feasible allocation of speaker/code sets to 15 stanzas per stage.
// Each token denotes one turn. The first digit indexes the person, the rest
// index their codes, all zero-based in manual order. The order within a
// stanza, which affects moving windows, is sampled below. These are design
// inputs, unrelated to the independent random networks used for validation.
// Plan also constrains the aggregate participation-weighted pair count to 457.
const schedule = [
  [ // Plan
    "00 01 30 30 867",
    "001 016 11 11 36 8136",
    "116 201 201 36 813",
    "113 137 27 31 317",
    "147 301 75 801 801",
    "416 416 76 76 93 967",
    "53 502 61 613 706 747 91",
    "401 50 526 70 716",
    "406 414 66 746 901",
    "50 50 67 601 906",
    "001 001 124 436 436 57",
    "012 26 212 32 8126",
    "26 206 437 60 60 73 96",
    "006 006 41 416 607 71 916",
    "006 006 20 20 401 64"
  ],
  [ // Teach
    "005 12 12 802 807",
    "02 02 14 137 227 227 328",
    "23 23 33 302 837 837",
    "037 037 217 327 87",
    "002 27 27 347 847",
    "47 523 523 66 602 92 925",
    "42 47 53 62 62",
    "527 67 737 737 97",
    "52 52 62 72 77",
    "503 527 607 607 77",
    "123 137 37 424 424 728",
    "124 37 337 47 47 72 803",
    "026 27 227 61 71 92 92",
    "02 02 27 40 40",
    "123 123 427 427 607 607"
  ],
  [ // Reflect
    "138 145 24 214 3148 85",
    "08 08 22 215 358",
    "08 078 135 25 225 90",
    "114 22 248 3145 84 84",
    "005 045 24 345 345 838 847",
    "40 425 624 78 78",
    "436 53 534 77 77 92",
    "48 48 65 645 728",
    "445 55 68 98 98",
    "418 418 57 64 71 925",
    "05 538 63 65 738",
    "138 58 58 65 75 75 878",
    "026 348 348 605 627 78 78",
    "04 156 758 845 935 945",
    "03 28 28 42 43 52 52"
  ]
];

const topics = [
  ["the fraction strips", "the equal parts", "the number line", "the ratio table", "the final estimate"],
  ["the first reading", "the size of the sample", "the change in temperature", "the control group", "the second trial"],
  ["the shared graph", "the units on the axes", "the surprising result", "the written prediction", "the exit question"]
];
const prompts = [
  ["What would help us check #?", "How should we introduce #?", "What did the class notice about #?"],
  ["I expect pupils to disagree about #.", "A second example might change how they interpret #."],
  ["Three notebooks show #.", "Our observation notes mention # twice.", "We have two different responses about #."],
  ["The change of scale explains the confusion over #.", "The comparison works because both groups can see #."],
  ["This leaves out another possible reading of #.", "One answer alone cannot settle the question about #."],
  ["I had underestimated the difficulty of #.", "Looking back, we moved too quickly past #."],
  ["I will record the responses about #.", "Can you lead the discussion about # while I take notes?"],
  ["One pupil tried to draw # before answering.", "The pair at the back reasoned aloud about #."],
  ["Let's add a second prompt about #.", "We should allow more time for # in the next lesson."]
];

export function generateTeachers(order: "alternating" | "unconstrained"): SenaDataset {
  const seed = 20261212;
  const random = randomStream(seed);
  const people = showcase.people.map(({ id, label, role, group, initials }) => ({ id, label, role, group, initials }));
  const palette = ["#8359ca", "#9164d5", "#2d65be", "#127c9b", "#c45452", "#15796b", "#ae631e", "#9b447b", "#475ca7"];
  const codebook = showcase.codes.map((code, i) => ({
    ...code, color: palette[i], description: "Simulated example: " + prompts[i][0].replace("#", topics[0][0])
  }));
  const dataset: SenaDataset = {
    metadata: {
      datasetVersion: order === "alternating" ? "sena-teachers-simulated-v2" : "sena-teachers-stress-v1",
      consent: {
        instrument: "Simulation only. No participants were recruited or observed.",
        date: "2026-12-12",
        scope: "Synthetic five-table example calibrated to the Four Views manual. No empirical or assessment use."
      },
      retention: { policy: "Generated with teacher-design.ts, " + order + " order, seed " + seed + "." },
      pseudonymization: { personIdPolicy: "opaque", rosterMapping: "not-stored" },
      codebook: { id: "teacher-simulation", version: "v2", contentHash: createHash("sha256").update(JSON.stringify(codebook)).digest("hex") }
    },
    people, codebook, interactions: [], utterances: [], coded_segments: []
  };
  for (const [stageIndex, stanzas] of schedule.entries()) {
    const { label: stage, S, interactions, people: speakers } = showcase.scopes[stageIndex + 1];
    // Split aggregate directed weights into positive replies at distinct
    // source turns. Each speaker has at most one addressed reply per turn.
    const replies = S.map(([person, target, weight]) => ({ person, target, weight }));
    while (replies.length < interactions) {
      const open = replies.filter(({ person, weight }) => weight > 1 &&
        replies.filter(r => r.person === person).length < speakers[person].segments);
      assert(open.length > 0);
      const tie = open[Math.floor(random() * open.length)];
      const part = 1 + Math.floor(random() * (tie.weight - 1));
      tie.weight -= part;
      replies.push({ ...tie, weight: part });
    }
    const turns = stanzas.flatMap((line, index) => {
      const lesson = Math.floor(index / 5);
      const topic = topics[lesson][index % 5];
      const tokens = line.split(" ");
      let sequence = shuffle(tokens, random);
      if (order === "alternating") {
        // Independent draws within each stanza, conditional on a change of
        // speaker between successive turns. Keep the unconstrained draw as
        // a separate numerical stress case for the ENA node fit.
        const repeats = () => sequence.some((token, i) => i > 0 && token[0] === sequence[i - 1][0]);
        for (let attempt = 0; attempt < 100 && repeats(); attempt++) sequence = shuffle(tokens, random);
        assert(!repeats());
      }
      return sequence.map(token => {
        const [person, ...ids] = Array.from(token, Number);
        const turnIndex = dataset.utterances.length + 1;
        const text = ids.map(i => prompts[i][Math.floor(random() * prompts[i].length)].replace("#", topic)).join(" ");
        const row = { personId: people[person].id, unitId: "lesson-" + (lesson + 1),
          stanzaId: stage + "-" + (index % 5 + 1), stage, turnIndex, text };
        const id = "utterance-" + turnIndex;
        dataset.utterances.push({ id, ...row });
        dataset.coded_segments.push({ segmentId: "segment-" + turnIndex, utteranceId: id, ...row,
          codes: ids.map(i => codebook[i].id) });
        return { person, turnIndex, index };
      });
    });
    const available = shuffle(turns, random);
    for (const { person, target, weight } of shuffle(replies, random)) {
      const choices = available.filter(t => t.person === person);
      const selected = choices.find(t => turns.some(x => x.person === target && x.index === t.index)) ?? choices[0];
      assert(selected);
      available.splice(available.indexOf(selected), 1);
      dataset.interactions.push({ source: people[person].id, target: people[target].id, weight,
        channel: "simulated-address", stage, turnIndex: selected.turnIndex,
        evidence: "Simulated address to " + people[target].label + " at turn " + selected.turnIndex });
    }
  }
  dataset.interactions.sort((a, b) => a.turnIndex! - b.turnIndex!);
  return dataset;
}
