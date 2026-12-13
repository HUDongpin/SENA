import { Fragment, useMemo, type CSSProperties, type KeyboardEvent } from "react";
import { layers, type Layer, type PlotSource, type Scope } from "./data";
import {
  describe, layerKey, lineWidth, numberText, pct, teamColor, tieNames, unitFor, viewKey,
  type Display, type Fact, type Mark, type View
} from "./display";
import type { Geometry } from "./projection";

type DetailsProps = {
  view: View;
  source: PlotSource;
  scope: Scope;
  display: Display;
  plane: Geometry["plane"];
};

export function MarkInfo({ info, compact = false, pinned = false }: {
  info: ReturnType<typeof describe>; compact?: boolean; pinned?: boolean;
}) {
  return <>
    <div className="kicker">
      <span className={"key-" + info.kind} style={info.kind === "ring" ? { borderColor: info.color } : { background: info.color }} />
      {info.kicker}
      {pinned && <span className="pinned">Pinned</span>}
    </div>
    <div className={compact ? "tip-title" : "sel-title"}>{info.title}</div>
    {!compact && <div className="sel-sub">{info.sub}</div>}
    <dl className="facts">
      {info.rows.slice(0, compact ? 2 : undefined).map(([name, value, note]) =>
        <Fragment key={name}><dt>{name}</dt><dd>{value}</dd>{note && <dd className="note">{note}</dd>}</Fragment>)}
    </dl>
    {!compact && info.lists?.map(list => list.items.length > 0 && <Fragment key={list.title}>
      <div className="sel-list-title">{list.title}</div>
      <ul className="sel-list">{list.items.map(([label, value], i) =>
        <li key={i}><span>{label}</span><b>{value}</b></li>)}</ul>
    </Fragment>)}
  </>;
}

export function Caption({ view, source, scope, display, plane, threshold }: DetailsProps & { threshold: number }) {
  const { ena } = scope;
  const shown = layers.filter(layer => display[layer].inView);
  const counts = shown.map(layer => {
    const d = display[layer], name = layerKey[layer].noun;
    if (!d.visible) return `${layer} hidden (${d.total} ${name})`;
    return `${layer} ${d.drawn} of ${d.total} ${name}` + (d.total ? ` (weight ≥ ${numberText(d.minimum)})` : "");
  });
  const scale = shown.map(layer => layer + " " + numberText(source.max[layer])).join(", ");
  const socialNote = source.disconnected
    ? "The social layout is fixed across scopes. Spacing between disconnected components has no analytical meaning."
    : "A stress layout of the full conversation fixes each person’s place across scopes. Only their relative closeness carries meaning.";
  const enaNote = plane.available
    ? `The ENA plane uses ${ena.engine}, ${ena.units} units, ${ena.dims[0]} ${pct(ena.variance[0])} and ${ena.dims[1]} ${pct(ena.variance[1])} of variance. Each scope has its own fit. ` +
      "W counts stanzas with both codes. Compare positions only within a scope."
    : "A two-dimensional ENA projection is unavailable for this scope. Codes follow codebook order around a circle. Only the links and counts carry meaning.";
  return <figcaption id="caption">
    <p><strong>{viewKey[view].name} · {scope.label}</strong>
      {scope.turns && ` · turns ${scope.turns[0]}–${scope.turns[1]}`}
      {` · ${source.people.length} people · ${source.codes.length} codes · ${scope.segments} coded segments. `}
      Drawn at threshold {threshold.toFixed(2)} of {shown.length === 1 ? "the layer’s" : "each layer’s"} maximum
      {" · "}{counts.join(", ")}.
    </p>
    <p>Line width is proportional to weight, with a 0.9 px floor. Each layer uses its full-conversation maximum ({scale}) across scopes.{" "}
      {view === "fusion" && <>{enaNote} {socialNote} Bridge lengths and angles have no analytical meaning.</>}
      {view === "sna" && <>{socialNote} {source.directed ? "Opposing arrows show reciprocal ties." : "The social network is undirected."}</>}
      {view === "ena" && <>{plane.available && `Both axes use equal units with a grid line every ${plane.step}. Small tinted dots mark unit points. `}{enaNote}</>}
      {view === "between" && <>People follow the main axis of the social layout. Codes are ordered once to reduce weighted bridge crossings. Positions along the bands indicate order only.</>}
    </p>
    {scope.independentCP && display.B.inView && <p>Bridges show B<sub>PC</sub>. This scope has independent code-to-person evidence in B<sub>CP</sub>, which is available in the studio matrices and excluded from these counts.</p>}
  </figcaption>;
}

function range(values: number[]) {
  if (!values.length) return "—";
  const lo = Math.min(...values), hi = Math.max(...values);
  return lo === hi ? String(lo) : lo + "–" + hi;
}

export function viewStats({ view, source, scope: sc, plane }: Pick<DetailsProps, "view" | "source" | "scope" | "plane">): Fact[] {
  const p = source.people.length, n = source.codes.length;
  if (view === "sna") return [
    ["Social ties", sc.S.length, "of " + p * (p - 1) / (source.directed ? 1 : 2) + " possible"],
    ["Density", p > 1 ? sc.social.density.toFixed(2) : "—"],
    ["Reciprocity", source.directed && sc.S.length ? sc.social.reciprocity.toFixed(2) : "—"],
    ["Communities", sc.social.communityCount]
  ];
  if (view === "ena") return [
    ["Code links", sc.W.length, "of " + n * (n - 1) / 2 + " possible"],
    ["Units", sc.ena.units, sc.ena.conversations + " conversations"],
    [sc.ena.dims[0] || "Axis 1", plane.available ? pct(sc.ena.variance[0]) : "—", "of variance"],
    [sc.ena.dims[1] || "Axis 2", plane.available ? pct(sc.ena.variance[1]) : "—", "of variance"]
  ];
  if (view === "between") {
    const people = source.people.map(() => 0), codes = source.codes.map(() => 0);
    const max = sc.B.reduce((m, [a, b, w]) => {
      people[a]++;
      codes[b]++;
      return Math.max(m, w);
    }, 0);
    const winners = sc.B.filter(tie => tie[2] === max);
    const note = winners.length === 1 ? tieNames(source, "B", winners[0]).join(" → ") :
      winners.length > 1 ? winners.length + " bridges tie" : undefined;
    return [
      ["Bridges", sc.B.length, "of " + p * n + " possible"],
      ["Heaviest bridge", max ? numberText(max) : "—", note],
      ["Codes per person", range(people)],
      ["People per code", range(codes)]
    ];
  }
  const absent = sc.codes.filter(c => !c.segments).length;
  return [["People", p], ["Codes", n, absent ? absent + " absent in this scope" : ""],
    ["Coded segments", sc.segments], ["Interactions", sc.interactions]];
}

function ViewCard(props: DetailsProps) {
  const { view, scope, display, plane } = props;
  const meta = viewKey[view];
  return <section className="card view-card" id="view-card" data-view={view} aria-live="polite">
    <h2>View</h2>
    <div className="view-name"><i aria-hidden="true" />{meta.name}</div>
    <p className="view-desc">{!plane.available && display.W.inView
      ? "The ENA fit is unavailable. Codes are in codebook order and W still shows stanza co-occurrence." : meta.description}</p>
    <div className="matrix" aria-label="This view in the fusion block matrix">
      <span className="lhs">A<sub>fusion</sub> =</span>
      <div id="blocks" className="blocks" aria-hidden="true">
        {(["S", "B", "B", "W"] as const).map((l, i) =>
          <span key={i} data-layer={l} className={display[l].visible && !(i === 2 && scope.independentCP) ? "" : "dim"}
            style={{ "--c": layerKey[l].color } as CSSProperties}>
            {i === 2 ? (scope.independentCP ? <b>B<sub>CP</sub></b> : "Bᵀ") : l}
          </span>)}
      </div>
      <p>{scope.independentCP && display.B.inView ? "B shows person-to-code ties. The independent reverse block is excluded." : meta.blocks}</p>
    </div>
    <dl className="stats" id="stats">
      {viewStats(props).map(([label, value, note]) => <div key={label}>
        <dt>{label}</dt><dd>{value}{note && <small>{note}</small>}</dd>
      </div>)}
    </dl>
  </section>;
}

function LayerKey({ source, display, view, toggle }: DetailsProps & { toggle: (layer: Layer) => void }) {
  return <section className="card"><h2>Layers</h2><div id="layers">
    {layers.map(layer => {
      const d = display[layer], meta = layerKey[layer], max = source.max[layer];
      const samples = max === 0 ? [] : [...new Set(max < 1 ? [max / 2, max] : [1, Math.max(1, Math.round(max / 2)), max])];
      return <div key={layer} className={"layer" + (d.inView ? "" : " absent")} data-layer={layer}
        style={{ "--c": meta.color } as CSSProperties}>
        <button type="button" className="switch" role="switch" aria-checked={d.visible}
          aria-label={`Show ${meta.name} (${layer})`} disabled={view !== "fusion"} onClick={() => toggle(layer)} />
        <div className="layer-name">{layer} · {meta.name}</div>
        <div className="layer-what">
          <span>{layer === "S" && !source.directed ? "person ↔ person" : meta.what}</span>
          <small>{!d.inView ? "not in this view" : !d.visible ? "hidden" :
            d.drawn === d.total ? `${d.total} drawn` : `${d.drawn} of ${d.total} drawn`}</small>
        </div>
        <div className="scale">
          {samples.map(w => <div key={w}>
            <svg width="34" height="12" viewBox="0 0 34 12" aria-hidden="true">
              <line x1="3" y1="6" x2="31" y2="6" stroke={meta.color} strokeWidth={lineWidth(layer, w, max)} strokeLinecap="round" />
            </svg>{numberText(w)}
          </div>)}
          <div className="cap">{max ? unitFor(source, layer) : "No ties in this layer"}</div>
        </div>
      </div>;
    })}
  </div></section>;
}

function NodeKey({ source, view, plane }: DetailsProps) {
  return <section className="card"><h2>Nodes</h2><div className="nodes">
    {view !== "ena" && <div className="row">
      <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
        <circle cx="13" cy="13" r="11" className="disc team-0" />
        <text x="13" y="13" className="initials">{source.people[0]?.initials.slice(0, 2)}</text>
      </svg>
      <div><b>Person</b> on the SNA layer. Size shows social strength and tint shows group.</div>
    </div>}
    {(view !== "ena" || plane.available) && <div className="teams">{source.teams.map((team, i) =>
      <span key={team}><i style={{ borderColor: teamColor(i), background: teamColor(i, true) }} />{team}</span>)}</div>}
    {view !== "sna" && <div className="row">
      <svg width="26" height="26" aria-hidden="true"><circle cx="13" cy="13" r="7.5" className="code-dot" /></svg>
      <div><b>Code</b> {view === "between" ? "on the lower band." : plane.available ? "at its ENA node position." : "in codebook order."} Area grows with the number of coded segments.</div>
    </div>}
    {(view === "fusion" || view === "ena") && plane.available && <div className="row">
      <svg width="26" height="26" aria-hidden="true"><circle cx="13" cy="13" r="3.4" className="unit dot-1" /></svg>
      <div><b>Unit point</b> shows where a person falls on the ENA plane.</div>
    </div>}
  </div></section>;
}

export function Sidebar({ toggle, pin, hover, clear, ...props }: DetailsProps & {
  toggle: (layer: Layer) => void; pin: Mark | null; hover: Mark | null; clear: () => void;
}) {
  const selected = pin ?? hover;
  return <aside className="side" aria-label="View, key and selection">
    <ViewCard {...props} />
    <LayerKey {...props} toggle={toggle} />
    <NodeKey {...props} />
    <section className="card selection">
      <h2>Selection {pin && <button type="button" onClick={clear} className="clear-pin">Clear</button>}</h2>
      <div id="selection" tabIndex={-1} aria-live={pin ? "polite" : "off"}>
        {selected ? <MarkInfo info={describe(props.source, props.scope, selected)} pinned={!!pin} /> :
          <p className="empty">Hover over {viewKey[props.view].marks} to read its values. Click to pin it. A click on the background or Escape clears the selection.</p>}
      </div>
    </section>
  </aside>;
}

export function navigateTabs<T extends string>(event: KeyboardEvent, ids: readonly T[], current: T, select: (id: T) => void) {
  const index = ids.indexOf(current);
  const next = ({ ArrowLeft: index - 1, ArrowUp: index - 1, ArrowRight: index + 1, ArrowDown: index + 1,
    Home: 0, End: ids.length - 1 } as Record<string, number>)[event.key];
  if (typeof next !== "number") return;
  event.preventDefault();
  const position = (next + ids.length) % ids.length;
  select(ids[position]);
  event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[position]?.focus();
}

export function TieTable({ source, scope, display, view, tab, setTab }: DetailsProps & {
  tab: Layer; setTab: (tab: Layer) => void;
}) {
  const rows = useMemo(() => [...scope[tab]].sort((a, b) => b[2] - a[2] || a[0] - b[0] || a[1] - b[1]), [scope, tab]);
  const heads = tab === "S" ? source.directed ? ["From", "To"] : ["Person", "Person"] :
    tab === "W" ? ["Code", "Code"] : ["Person", "Code"];
  return <section className="card table-card">
    <details id="table-details">
      <summary>Table view <small id="table-note">{scope.label} · {scope.S.length} S ties, {scope.W.length} W links, {scope.B.length} B bridges
        {!display[tab].inView && ` · ${tab} is outside the ${viewKey[view].name} view`}</small></summary>
      <div className="table-body">
        <div className="tabs" role="tablist" aria-label="Layer" id="tabs" onKeyDown={e => navigateTabs(e, layers, tab, setTab)}>
          {layers.map(l => <button key={l} type="button" role="tab" id={"table-tab-" + l} aria-controls="table-scroll" data-layer={l}
            tabIndex={tab === l ? 0 : -1} aria-selected={tab === l} onClick={() => setTab(l)}>
            <span className="key-line" style={{ background: layerKey[l].color }} />{l} · {layerKey[l].name}</button>)}
        </div>
        <div className="scroll" tabIndex={0} id="table-scroll" role="tabpanel" aria-labelledby={"table-tab-" + tab} key={tab}>
          <table aria-label={layerKey[tab].name + " in " + scope.label}>
            <thead><tr><th>{heads[0]}</th><th>{heads[1]}</th>
              <th className="n" aria-label={unitFor(source, tab)}>
                <span className="wide-heading">{unitFor(source, tab)}</span><span className="short-heading">Weight</span>
              </th>
              <th aria-label="Share of layer maximum">Share<span className="wide-heading"> of layer maximum</span></th>
              <th>Drawn</th></tr></thead>
            <tbody>
              {!rows.length && <tr><td colSpan={5}>No ties in this scope.</td></tr>}
              {rows.map((tie, i) => {
                const [a, b] = tieNames(source, tab, tie);
                const drawn = display[tab].keeps(tie[2]);
                const share = pct(tie[2] / source.max[tab]);
                return <tr key={i} className={drawn ? "" : "off"}>
                  <td>{a}</td><td>{b}</td><td className="n">{numberText(tie[2])}</td>
                  <td className="bar" title={share}><span className="sr-only">{share}</span>
                    <i style={{ width: share, background: layerKey[tab].color }} /></td>
                  <td>{drawn ? "yes" : "no"}</td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>
      </div>
    </details>
  </section>;
}
