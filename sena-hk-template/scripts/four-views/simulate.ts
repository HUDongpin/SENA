import type { SenaDataset } from "../../lib/sena/types";
import { randomStream, shuffle } from "./random";

const stages = ["Plan", "Teach", "Reflect"];
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

export type Design = {
  within: number;
  between: number;
  topic: number;
  shuffleTopics?: boolean;
  groupedStanzas?: boolean;
  noise?: number;
  extraCodeDifference?: number;
};

// The latent partition and the second set of dyads never enter a SENA table.
// The administrative A/B groups are balanced and unrelated to that partition.
export function simulate(seed: number, design: Design, n = 16, turns = 12) {
  const draw = randomStream(seed);
  const social = randomStream(seed ^ 0x94d049bb);
  const coding = randomStream(seed ^ 0x9e3779b9);
  const heldOut = randomStream(seed ^ 0x85ebca6b);
  const labels = shuffle(range(n).map(i => Number(i < n / 2)), draw);
  const topics = design.shuffleTopics ? shuffle(labels, draw) : labels;
  const actors = range(n);
  const people = actors.map(i => ({
    id: "P" + String(i + 1).padStart(2, "0"), label: "Simulated actor " + (i + 1),
    group: i < n / 2 ? "A" : "B", role: "Teacher"
  }));
  const codebook = range(6).map(i => ({ id: "C" + (i + 1), label: "Code " + (i + 1),
    family: "Simulated", description: "Simulated code", color: "#5566aa" }));
  const data: SenaDataset = { people, codebook, utterances: [], interactions: [], coded_segments: [] };
  const dyads: { i: number; j: number; tie: boolean }[] = [];
  // Each actor makes one contribution per round and sometimes a second
  // code in the same turn. Four successive speakers share one stanza.
  for (let round = 0; round < turns; round++) {
    const stage = stages[Math.floor(round * 3 / turns)];
    const order = shuffle(actors, coding);
    // A change of stanza membership alone leaves every speaker and code
    // count unchanged. No ID or metadata column identifies the latent team.
    const blocks = design.groupedStanzas ? [...order].sort((a, b) => labels[a] - labels[b]) : order;
    order.forEach(i => {
      const turnIndex = data.utterances.length + 1;
      const id = "U" + turnIndex;
      const record = { turnIndex, personId: people[i].id, unitId: "R" + round,
        stanzaId: "block-" + Math.floor(blocks.indexOf(i) / 4), stage, text: "Simulated turn " + turnIndex };
      const topic = coding() < design.topic ? topics[i] : 1 - topics[i];
      const primary = 3 * topic + Math.floor(3 * coding());
      const paired = coding() < 0.8 ? 3 * topic + (primary + 1 + Math.floor(2 * coding())) % 3
        : 3 * (1 - topic) + Math.floor(3 * coding());
      const second = 0.5 + (i < n / 2 ? 0.5 : -0.5) * (design.extraCodeDifference ?? 0);
      const ids = coding() < second ? [primary, paired] : [primary];
      // Replacement noise keeps the number of active codes on each turn fixed.
      const replacement = shuffle(range(6), coding);
      const chosen = coding() < (design.noise ?? 0) ? replacement.slice(0, ids.length) : ids;
      data.utterances.push({ ...record, id });
      data.coded_segments.push({ ...record, segmentId: "Z" + turnIndex, utteranceId: id,
        codes: chosen.map(c => codebook[c].id) });
    });
  }
  const bySpeaker = people.map(p => data.utterances.filter(u => u.personId === p.id));
  for (const i of actors) for (let j = i + 1; j < n; j++) {
    const p = labels[i] === labels[j] ? design.within : design.between;
    dyads.push({ i, j, tie: heldOut() < p });
    const present = social() < p;
    const [a, b] = social() < .5 ? [i, j] : [j, i];
    const { stage, turnIndex } = bySpeaker[a][Math.floor(social() * turns)];
    if (present) data.interactions.push({ source: people[a].id, target: people[b].id,
      stage, turnIndex, weight: 1, channel: "simulated", evidence: "Simulated interaction " + turnIndex });
  }
  return { data, labels, dyads };
}
