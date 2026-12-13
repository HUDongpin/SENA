import { layers, type Layer, type PlotSource, type Scope } from "./data";
import type { Point, Tie } from "./layout";

export const views = ["fusion", "sna", "ena", "between"] as const;
export type View = typeof views[number];
export type Visibility = Record<Layer, boolean>;
export type Mark = { type: Layer | "P" | "C"; index: number };
export const defaultCamera = { yaw: -26, pitch: 27, spacing: 1.5 };
export type Camera = typeof defaultCamera;
export const allLayers: Visibility = { S: true, W: true, B: true };
export const layerKey = {
  S: { name: "Social ties", what: "person → person", unit: "Interaction weight", noun: "social ties", px: 9, color: "var(--s)" },
  W: { name: "Epistemic co-occurrence", what: "code + code", unit: "Stanzas with both codes", noun: "code links", px: 10, color: "var(--w)" },
  B: { name: "Person–code bridges", what: "person → code", unit: "Coded segments", noun: "bridges", px: 5.5, color: "var(--b)" }
};
export const viewKey = {
  fusion: {
    name: "Fusion", layer: null,
    description: "Both layers, stacked. The social network floats above the ENA plane, and the bridges join each person to the codes they use.",
    blocks: "All four blocks. The diagonal blocks are the two layers and the off-diagonal blocks are the bridges between them.",
    marks: "a person, a code or a tie"
  },
  sna: {
    name: "SNA layer", layer: "S",
    description: "The upper layer shows who talks with whom and how much. It has no axes or grid.",
    blocks: "The S block joins people to people.",
    marks: "a person or a social tie"
  },
  ena: {
    name: "ENA layer", layer: "W",
    description: "The lower layer shows how codes co-occur, on the ENA plane with its axes and grid.",
    blocks: "The W block joins codes to codes.",
    marks: "a code, a link or a unit point"
  },
  between: {
    name: "Between layers", layer: "B",
    description: "The bridges on their own, seen from the side. Each layer becomes a band, and each line joins a person to a code they used.",
    blocks: "The off-diagonal blocks show the person-to-code matrix and its transpose.",
    marks: "a person, a code or a bridge"
  }
} as const;

export function viewFromHash(hash: string): View | undefined {
  const value = new URLSearchParams(hash.slice(1)).get("view");
  return views.find(view => view === value);
}

export const pct = (value?: number | null) => value != null && Number.isFinite(value)
  ? (value * 100).toFixed(1) + "%" : "—";
export const numberText = (value: number) => Number(value.toPrecision(12)).toString();
export const sameMark = (a: Mark | null, b: Mark | null) => !!a && !!b && a.type === b.type && a.index === b.index;
export const lineWidth = (layer: Layer, weight: number, maximum: number) =>
  maximum > 0 ? Math.max(0.9, layerKey[layer].px * weight / maximum) : 0;
export function unitFor(source: PlotSource, layer: Layer) {
  return source.confidence && layer === "B" ? "Sum of confidence" : layerKey[layer].unit;
}

export function teamColor(i: number, fill = false) {
  if (i < 3) return "var(--team-" + i + (fill ? "-fill" : "") + ")";
  const stroke = "hsl(" + ((i * 137.508) % 360) + " 55% 48%)";
  return fill ? "color-mix(in srgb, " + stroke + " 16%, var(--surface))" : stroke;
}

export type LayerState = {
  inView: boolean;
  visible: boolean;
  minimum: number;
  total: number;
  drawn: number;
  aboveCut: (weight: number) => boolean;
  keeps: (weight: number) => boolean;
};
export type Display = Record<Layer, LayerState>;

// One predicate drives SVG marks, hit targets, captions, keys and table rows.
// Count layers follow the manual's ceiling rule. Fractional weights (e.g. a
// confidence-weighted bridge) retain their actual units, including below one.
export function displayFor(source: PlotSource, scope: Scope, view: View, threshold: number, show: Visibility): Display {
  function state(layer: Layer): LayerState {
    const inView = view === "fusion" || viewKey[view].layer === layer;
    const visible = inView && (view !== "fusion" || show[layer]);
    const raw = threshold * source.max[layer];
    const fractional = source.scope(0)[layer].some(t => !Number.isInteger(t[2])) ||
      scope[layer].some(t => !Number.isInteger(t[2]));
    const minimum = fractional ? raw : Math.max(1, Math.ceil(raw - 1e-9));
    const aboveCut = (weight: number) => weight > 0 && weight >= minimum * (1 - 1e-12);
    const keeps = (weight: number) => visible && aboveCut(weight);
    const total = scope[layer].length;
    const drawn = scope[layer].reduce((n, edge) => n + Number(keeps(edge[2])), 0);
    return { inView, visible, minimum, total, drawn, aboveCut, keeps };
  }
  return { S: state("S"), W: state("W"), B: state("B") };
}

export function markVisible(mark: Mark, scope: Scope, view: View, display: Display) {
  if (mark.type === "P") return view !== "ena" || !!scope.ena.points[mark.index];
  if (mark.type === "C") return view !== "sna";
  const tie = scope[mark.type][mark.index];
  return !!tie && display[mark.type].keeps(tie[2]);
}

export function highlights(mark: Mark | null, scope: Scope, display: Display) {
  const lit = { S: new Set<number>(), W: new Set<number>(), B: new Set<number>(), P: new Set<number>(), C: new Set<number>() };
  if (!mark) return lit;
  lit[mark.type].add(mark.index);
  for (const layer of layers) {
    const from = layer === "W" ? "C" : "P", to = layer === "S" ? "P" : "C";
    scope[layer].forEach(([a, b, w], i) => {
      if (!display[layer].keeps(w)) return;
      if ((mark.type === layer && mark.index === i) || (mark.type === from && a === mark.index) || (mark.type === to && b === mark.index)) {
        lit[layer].add(i);
        lit[from].add(a);
        lit[to].add(b);
      }
    });
  }
  return lit;
}

export function tieNames(source: PlotSource, layer: Layer, [a, b]: Tie) {
  return [(layer === "W" ? source.codes : source.people)[a].label,
    (layer === "S" ? source.people : source.codes)[b].label];
}
export type Fact = [label: string, value: string | number, note?: string];
type Description = {
  kind: "line" | "ring" | "dot";
  color?: string;
  kicker: string;
  title: string;
  sub: string;
  rows: Fact[];
  lists?: { title: string; items: Fact[] }[];
};

const descending = (a: Tie, b: Tie) => b[2] - a[2];
const position = (p: Point | null) => p ? p.map(v => v.toFixed(2)).join(", ") : "Unavailable";

export function describe(source: PlotSource, sc: Scope, { type, index: i }: Mark): Description {
  const { people, codes, directed } = source;
  const axes = sc.ena.dims.length === 2 ? " (" + sc.ena.dims.join(", ") + ")" : "";
  if (type === "P") {
    const p = people[i];
    const partners = people.map(() => ({ sent: 0, received: 0 }));
    let sent = 0, received = 0;
    for (const [a, b, w] of sc.S) {
      if (a === i) { sent += w; partners[b].sent += w; }
      if (b === i) { received += w; partners[a].received += w; }
    }
    const social = partners.map(({ sent, received }, j) => ({ sent, received, j, total: sent + received }))
      .filter(item => item.total > 0).sort((a, b) => b.total - a.total);
    return {
      kind: "ring", color: teamColor(source.teams.indexOf(p.group)), kicker: "Person",
      title: p.label, sub: [p.role, p.group].filter(Boolean).join(" · "),
      rows: [
        ["Social strength", numberText(sc.people[i].strength), directed ? "sends " + numberText(sent) + " · receives " + numberText(received) : undefined],
        ["Coded segments", sc.people[i].segments],
        ["ENA position" + axes, position(sc.ena.points[i])]
      ],
      lists: [
        { title: "Strongest bridges (B)", items: sc.B.filter(([p]) => p === i).sort(descending).slice(0, 3)
          .map(([, c, w]) => [codes[c].label, numberText(w)]) },
        { title: "Strongest social ties (S)", items: social.slice(0, 3)
          .map(s => [people[s.j].label, directed ? "sent " + numberText(s.sent) + " · received " + numberText(s.received) : numberText(s.total)]) }
      ]
    };
  }
  if (type === "C") {
    const code = codes[i];
    const links = sc.W.filter(([a, b]) => a === i || b === i).sort(descending);
    const bridges = sc.B.filter(([, c]) => c === i).sort(descending);
    const absent = !sc.codes[i].segments;
    return {
      kind: "dot", kicker: "Code", title: code.label,
      sub: absent ? code.family + " · absent in this scope" : code.family,
      rows: [
        ["Coded segments", sc.codes[i].segments],
        ["Co-occurrence total", links.reduce((sum, tie) => sum + tie[2], 0), "Sum of W over its links"],
        ["Used by", bridges.length + " of " + people.length + " people"],
        ["ENA node" + axes, absent ? "Absent" : position(sc.ena.nodes[i])]
      ],
      lists: [
        { title: "Co-occurs most with (W)", items: links.slice(0, 3).map(([a, b, w]) => [codes[a === i ? b : a].label, w]) },
        { title: "Strongest contributors (B)", items: bridges.slice(0, 3).map(([p, , w]) => [people[p].label, numberText(w)]) }
      ]
    };
  }
  const tie = sc[type][i];
  const [a, b, w] = tie;
  const share = Math.round(100 * w / source.max[type]) + "% of the full-conversation maximum (" + numberText(source.max[type]) + ")";
  const rows: Fact[] = [[unitFor(source, type), numberText(w), share]];
  if (type === "S" && directed) {
    const reverse = sc.S.find(([u, v]) => u === b && v === a);
    rows.push(["Reverse tie", reverse ? numberText(reverse[2]) : "none",
      reverse ? people[b].label + " → " + people[a].label : "No return tie in this scope"]);
  }
  return {
    kind: "line", color: layerKey[type].color,
    kicker: ({ S: "Social tie · S", W: "Epistemic co-occurrence · W", B: "Person–code bridge · B" })[type],
    title: tieNames(source, type, tie).join(type === "W" ? " + " : type === "S" && !directed ? " ↔ " : " → "),
    sub: type === "S" ? (directed ? "Directed" : "Undirected") + " person-to-person tie" :
      type === "W" ? "Undirected code-to-code link" : "Joins the two layers",
    rows
  };
}
