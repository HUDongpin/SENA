import { Fragment, memo, useMemo } from "react";
import { axes, label, layerTags, nodeLabels } from "./annotations";
import { type Layer, type PlotSource, type Scope } from "./data";
import { highlights, lineWidth, sameMark, teamColor, viewKey, type Display, type Mark, type View } from "./display";
import { fix, line, pair, projectScene, socialArc, type Box, type Geometry, type Pose } from "./projection";

type SceneProps = {
  source: PlotSource;
  scope: Scope;
  view: View;
  labelView: View;
  display: Display;
  g: Geometry;
  pose: Pose;
  moving: boolean;
  active: Mark | null;
  pin: Mark | null;
};

function fade(opacity: number): React.CSSProperties {
  return opacity < 0.004 ? { display: "none" } : { opacity: opacity > 0.996 ? undefined : opacity };
}

export const Scene = memo(function Scene({ source, scope, view, labelView, display, g, pose, moving, active, pin }: SceneProps) {
  const lit = highlights(active, scope, display);
  const on = (type: Mark["type"], index: number) => lit[type].has(index) ? " lit" : "";
  const s = useMemo(() => projectScene(source, scope, g, pose), [source, scope, g, pose]);
  const sorted = useMemo(() => {
    const edges = (type: Layer) => scope[type].map(([a, b, w], i) => {
      const ratio = w / source.max[type];
      const opacity = type === "B" ? 0.13 + 0.5 * ratio : 0.3 + 0.64 * ratio;
      return { a, b, w, i, opacity, width: lineWidth(type, w, source.max[type]) };
    }).filter(edge => moving ? display[type].aboveCut(edge.w) : display[type].keeps(edge.w)).sort((x, y) => x.w - y.w);
    return { S: edges("S"), W: edges("W"), B: edges("B") };
  }, [scope, source, display, moving]);
  const social = useMemo(() => sorted.S.map(edge => ({
    ...edge, ...socialArc(s, edge.a, edge.b, edge.width * s.k, source.directed)
  })), [s, sorted, source.directed]);
  const { grid, tags, spots } = useMemo(() => {
    const obstacles: Box[] = [];
    const grid = pose.grid > 0 ? axes(labelView, g, s, scope, obstacles) : null;
    const tags = layerTags(labelView, g, s, obstacles);
    const spots = nodeLabels(g, s, labelView, source, scope, display, obstacles, social.flatMap(tie => tie.samples));
    return { grid, tags, spots };
  }, [display, g, pose.grid, s, scope, social, source, labelView]);

  const team = (i: number) => source.teams.indexOf(source.people[i].group);
  const straight = (type: "B" | "W", hit: boolean) => sorted[type].map(({ a, b, w, width, opacity, i }) => {
    const coords = line((type === "B" ? s.people : s.codes)[a].p, s.codes[b].p);
    const weight = width * s.k;
    return hit ? <line key={type + i} {...coords} className="hit hit-edge" data-t={type} data-i={i}
      strokeWidth={type === "B" ? Math.max(9, weight + 5) : Math.max(11, weight + 6)} /> :
      <line key={i} {...coords} className={"edge edge-" + type.toLowerCase() + on(type, i)} data-weight={w}
        strokeWidth={weight.toFixed(2)} style={{ "--o": opacity } as React.CSSProperties} />;
  });
  const hit = (type: "P" | "C", index: number) => ({
    "data-t": type, "data-i": index, tabIndex: 0, role: "button", className: "hit",
    "aria-pressed": sameMark(pin, { type, index }),
    "aria-label": type === "P"
      ? source.people[index].label + ", social strength " + scope.people[index].strength
      : "Code " + source.codes[index].label + ", " + scope.codes[index].segments + " coded segments"
  });
  const labelOpacity = pose.labels;
  return (
    <svg id="scene" className={"scene" + (active ? " focus" : "")} role="group"
      data-testid="sena-fusion-canvas" data-view={view} data-moving={moving}
      aria-label={viewKey[view].name + ". " + (view === "fusion" ? "Use arrow keys to turn and tilt. Home resets the view. " : "") +
        "Tab through nodes, press Enter to pin, and Escape to clear. Table view lists every tie."}
      viewBox={`0 0 ${g.width} ${g.height}`} style={{ height: g.height, "--label-size": g.size + "px" } as React.CSSProperties}>
      <g data-group="ena" style={fade(pose.concepts)}>
        <polygon className="plate-ena" points={s.bottom.map(pair).join(" ")} />
      </g>
      <g style={fade(pose.grid)}>{grid}</g>
      <g data-group="b" style={{ ...fade(pose.B), "--view-lift": 0.08 * pose.rail } as React.CSSProperties}>{straight("B", false)}</g>
      <g data-group="w" style={fade(pose.W)}>{straight("W", false)}</g>
      <g data-group="units" style={fade(pose.units)}>
        {pose.units > 0 && s.units.map((p, i) => p && <Fragment key={i}>
          <line className={"tether" + (view === "fusion" && active?.type === "P" && active.index === i ? " lit" : "")}
            {...line(s.people[i].p, p)} />
          <circle className={"unit" + (active?.type === "P" && active.index === i ? " lit" : "")}
            cx={fix(p[0])} cy={fix(p[1])} r={fix(3.2 * s.kn)} fill={teamColor(team(i))} />
        </Fragment>)}
      </g>
      <g data-group="codes" style={fade(pose.concepts)}>
        {pose.concepts > 0 && s.codes.map(({ p, r, absent }, i) =>
          <circle key={i} data-testid={"sena-node-code-" + i} className={"node code-dot" + (absent ? " absent" : "") + on("C", i)}
            cx={fix(p[0])} cy={fix(p[1])} r={fix(r)} />)}
      </g>
      <g data-group="codeLabels" style={fade(pose.concepts * labelOpacity)}>
        {s.codes.map(({ p, r, absent }, i) => <Fragment key={i}>
          {label(spots.codes[i], g.codesText[i], p, r, g.size, "label code" + (absent ? " absent" : "") + on("C", i))}
        </Fragment>)}
      </g>
      <g data-group="sna" style={fade(pose.social)}>
        <polygon className="plate-veil" points={s.top.map(pair).join(" ")} />
        <polygon className="plate-sna" points={s.top.map(pair).join(" ")} />
      </g>
      <g data-group="s" style={fade(pose.S)}>
        {social.map(({ i, w, width, opacity, shaft, arrow }) =>
          <g key={i} className={"edge edge-s" + on("S", i)} data-weight={w} style={{ "--o": opacity } as React.CSSProperties}>
            <path className="shaft" strokeWidth={(width * s.k).toFixed(2)} d={shaft} />
            {source.directed && <path className="head" d={arrow} />}
          </g>)}
      </g>
      <g data-group="people" style={fade(pose.social)}>
        {pose.social > 0 && s.people.map(({ p, r }, i) => {
          const pos = { cx: fix(p[0]), cy: fix(p[1]) };
          const initials = Array.from(source.people[i].initials).slice(0, 3).join("");
          const fontSize = Math.min(Math.max(9.5, 11 * Math.min(1, s.kn + 0.12)), 2.55 * r / Math.max(2, initials.length));
          return <g key={i} data-testid={"sena-node-person-" + i} className={"node" + on("P", i)}>
            <circle className="halo" {...pos} r={fix(r + 2.5)} />
            <circle className="disc" {...pos} r={fix(r)} stroke={teamColor(team(i))} fill={teamColor(team(i), true)} />
            {fontSize >= 6 && <text className="initials" x={pos.cx} y={fix(p[1] + 0.5)} style={{ fontSize }}>{initials}</text>}
          </g>;
        })}
      </g>
      <g data-group="personLabels" style={fade(pose.social * labelOpacity)}>
        {s.people.map(({ p, r }, i) => <Fragment key={i}>
          {label(spots.people[i], g.peopleText[i], p, r, g.size, "label person" + on("P", i))}
        </Fragment>)}
      </g>
      <g data-group="tags" style={fade(labelOpacity)}>{tags}</g>
      <g data-group="hits" style={{ pointerEvents: moving ? "none" : undefined }}>
        {straight("B", true)}
        {straight("W", true)}
        {social.map(({ i, width, shaft }) => <path key={i} className="hit hit-edge" data-t="S" data-i={i}
          d={shaft} strokeWidth={Math.max(11, width * s.k + 6)} />)}
        {(view === "fusion" || view === "ena") && s.units.map((p, i) => p &&
          <circle key={"unit" + i} {...hit("P", i)} data-via="unit" tabIndex={view === "ena" ? 0 : -1}
            aria-label={source.people[i].label + ", ENA unit point"} cx={fix(p[0])} cy={fix(p[1])} r={7} />)}
        {view !== "sna" && s.codes.map(({ p, r }, i) => <circle key={"c" + i} {...hit("C", i)}
          cx={fix(p[0])} cy={fix(p[1])} r={Math.max(r + 5, 12)} />)}
        {view !== "ena" && s.people.map(({ p, r }, i) => <circle key={"p" + i} {...hit("P", i)}
          cx={fix(p[0])} cy={fix(p[1])} r={r + 4} />)}
      </g>
    </svg>
  );
});
