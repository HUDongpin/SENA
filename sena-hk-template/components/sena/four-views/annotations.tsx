import type { ReactNode } from "react";
import type { PlotSource, Scope } from "./data";
import { pct, type Display, type View } from "./display";
import { clamp, type Point } from "./layout";
import { fix, line, rad, unit, type Box, type Geometry, type Scene } from "./projection";

function box([x, y]: Point, w: number, h = w): Box {
  return { x0: x - w, x1: x + w, y0: y - h, y1: y + h };
}
function overlaps(list: Box[], b: Box) {
  return list.some(a => b.x0 < a.x1 && b.x1 > a.x0 && b.y0 < a.y1 && b.y1 > a.y0);
}
function shift(p: Point, direction: Point, distance: number): Point {
  return [p[0] + direction[0] * distance, p[1] + direction[1] * distance];
}

export function axes(view: View, g: Geometry, s: Scene, sc: Scope, obstacles: Box[]) {
  const { project, z, hw } = s;
  const faceOn = view === "ena";
  const origin = project(0, 0, -z);
  const outX = faceOn || project(-1, 0, -z)[1] >= project(1, 0, -z)[1] ? -1 : 1;
  const outY = faceOn || project(0, -1, -z)[1] >= project(0, 1, -z)[1] ? -1 : 1;
  const rules: ReactNode[] = [], text: ReactNode[] = [];
  for (const axis of [0, 1]) {
    const side = axis === 0 ? outY : outX;
    const at = (u: number, v: number) => axis === 0 ? project(u * hw, v, -z) : project(v * hw, u, -z);
    // Projected axes are oblique. Offset labels along the screen normal to
    // their own edge so a change of tilt cannot squeeze them onto the ticks.
    const a = at(-1, side), b = at(1, side);
    const [dx, dy] = unit(a, b);
    const edge = at(0, side);
    const sign = dx * (edge[1] - origin[1]) - dy * (edge[0] - origin[0]) >= 0 ? 1 : -1;
    const out: Point = [-dy * sign, dx * sign];
    const ticks = axis === 0 ? g.plane.x : g.plane.y;
    ticks.forEach((tick, index) => {
      const id = axis + "-" + index;
      rules.push(<line key={id} className={tick.axis ? "axis" : "grid-line"} {...line(at(tick.at, -1), at(tick.at, 1))} />);
      if (g.narrow && ticks.length > 5 && index % 2) return;
      const left = faceOn && axis === 1;
      const gap = left ? (g.narrow ? 7 : 9) : g.narrow ? 11 : 14;
      const pos = shift(at(tick.at, side), out, gap);
      const width = Math.max(8, g.measure(tick.text, 11) / 2);
      const rect = box([pos[0] - (left ? width : 0), pos[1]], width + 2, 8);
      if (rect.x0 < 0 || rect.x1 > g.width || overlaps(obstacles, rect)) return;
      obstacles.push(rect);
      text.push(<text key={id} className="tick" x={fix(pos[0])} y={fix(pos[1] + 4)}
        style={{ textAnchor: left ? "end" : "middle" }}>{tick.text}</text>);
    });
    const offset = faceOn && axis === 1 ? (g.narrow ? 38 : 48) : g.narrow ? 33 : 37;
    const mid = shift(at(0, side), out, offset);
    let angle = Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI;
    if (angle > 90) angle -= 180;
    if (angle < -90) angle += 180;
    const title = sc.ena.dims[axis] + " · " + pct(sc.ena.variance[axis]);
    const width = g.measure(title, 12, 650) + 6;
    const cos = Math.abs(Math.cos(rad(angle))), sin = Math.abs(Math.sin(rad(angle)));
    const halfW = (width * cos + 16 * sin) / 2, halfH = (width * sin + 16 * cos) / 2;
    mid[0] = clamp(mid[0], halfW + 1, g.width - halfW - 1);
    mid[1] = clamp(mid[1], halfH + 1, g.height - halfH - 5);
    obstacles.push(box(mid, halfW, halfH));
    text.push(<text className="axis-title" key={"axis-" + axis}
      transform={`translate(${fix(mid[0])} ${fix(mid[1] + 4)}) rotate(${fix(angle)})`}>{title}</text>);
  }
  return <><g data-group="grid">{rules}</g><g data-group="gridText">{text}</g></>;
}

export function layerTags(view: View, g: Geometry, s: Scene, obstacles: Box[]) {
  const tags: ReactNode[] = [];
  const titles = { sna: "SNA layer", ena: "ENA layer", mid: "Between layers" };
  const subtitles = { sna: "S · social ties", ena: "W · co-occurrence", mid: "B · person → code" };
  const colors = { sna: "var(--s)", mid: "var(--b)", ena: "var(--w)" };
  type Tag = keyof typeof titles;
  const width = (id: Tag, sub = subtitles[id]) => Math.max(g.measure(titles[id], 13, 700) + 24, g.measure(sub, 11.5));
  function tag(id: Tag, x: number, y: number, end: boolean, sub = subtitles[id]) {
    const start = end ? x - g.measure(titles[id], 13, 700) - 22 : x;
    const left = end ? x - width(id, sub) : x;
    obstacles.push({ x0: left - 4, x1: left + width(id, sub) + 4, y0: y - 14, y1: y + 22 });
    tags.push(<g className="tag" key={id} textAnchor={end ? "end" : "start"}>
      <line className="tag-key" stroke={colors[id]} x1={start} x2={start + 14} y1={y - 4.5} y2={y - 4.5} />
      <text className="tag-title" x={end ? x : x + 22} y={y}>{titles[id]}</text>
      <text className="tag-sub" x={x} y={y + (end ? 16 : 15)}>{sub}</text>
    </g>);
  }
  if (view === "fusion") {
    const left = (quad: Point[]) => quad.reduce((a, b) => b[0] < a[0] ? b : a);
    const top = left(s.top), bottom = left(s.bottom);
    const beside = top[0] >= width("sna") + 22 && bottom[0] >= width("ena") + 22;
    tag("sna", beside ? top[0] - 16 : 12, beside ? top[1] - 3 : 20, beside);
    tag("ena", beside ? bottom[0] - 16 : 12, beside ? bottom[1] - 3 : g.height - 26, beside);
  } else if (view === "between") {
    const x = s.top[0][0] - 16;
    const y = (q: Point[]) => (q[0][1] + q[2][1]) / 2 - 3;
    const beside = g.rail.beside;
    tag("sna", beside ? x : 12, beside ? y(s.top) : 20, beside, "people");
    if (beside) tag("mid", x, (y(s.top) + y(s.bottom)) / 2, true);
    tag("ena", beside ? x : 12, beside ? y(s.bottom) : g.height - 26, beside, "codes");
  } else {
    const corner = (view === "sna" ? s.top : s.bottom)[3];
    const offset = view === "ena" ? 48 : 16;
    const beside = corner[0] - offset >= width(view) + 8;
    tag(view, beside ? corner[0] - offset : 12, beside ? corner[1] + 11 : 20, beside);
  }
  return tags;
}

type Spot = { x: number; y: number; anchor: "start" | "middle" | "end"; far?: boolean; angle?: number };

function placeLabel(g: Geometry, p: Point, radius: number, w: number, away: Point,
  taken: Box[], ties: Box[], code: boolean): Spot | null {
  const [x, y] = p;
  const directions: Point[] = [[1, 0], [-1, 0], [0, -1], [0, 1], [0.7, -0.7], [-0.7, -0.7], [0.7, 0.7], [-0.7, 0.7]];
  const score = ([dx, dy]: Point) => dx * away[0] + dy * away[1] + (dy === 0 ? 0.18 : 0);
  directions.sort((a, b) => score(b) - score(a));
  let nearLine: { spot: Spot; bounds: Box } | undefined;
  for (const reach of code ? [5, 30, 57, 81, 112] : [5]) {
    const r = radius + reach;
    for (const [dx, dy] of directions) {
      const x1 = x + Math.sign(dx) * r * (dy ? 0.72 : 1);
      const y1 = y + (dy === 0 ? g.size * 0.35 : Math.sign(dy) * r * (dx ? 0.72 : 1) + (dy < 0 ? -1 : g.size * (dx ? 0.72 : 0.78)));
      const start = x1 - (dx < 0 ? w : dx === 0 ? w / 2 : 0);
      const bounds = { x0: start - 2, x1: start + w + 2, y0: y1 - g.size, y1: y1 + g.size * 0.35 };
      if (bounds.x0 < 2 || bounds.x1 > g.width - 2 || bounds.y0 < 2 || bounds.y1 > g.height - 2 || overlaps(taken, bounds)) continue;
      const spot: Spot = { x: x1, y: y1, anchor: dx > 0 ? "start" : dx < 0 ? "end" : "middle", far: reach > 5 };
      if (overlaps(ties, bounds)) {
        nearLine ??= { spot, bounds };
        continue;
      }
      taken.push(bounds);
      return spot;
    }
    if (reach >= 57 && nearLine) break;
  }
  if (nearLine) {
    taken.push(nearLine.bounds);
    return nearLine.spot;
  }
  if (!code) return null;
  // In a dense mobile cluster, look for the nearest free line along either
  // margin. Leave geometry intact and connect a displaced label to its dot.
  for (let offset = 0; offset < g.height; offset += g.size + 4) {
    for (const cy of [y - offset, y + offset]) {
      if (cy < g.size + 4 || cy > g.height - g.size) continue;
      for (const left of [x < g.width / 2, x >= g.width / 2]) {
        const cx = left ? 6 + w / 2 : g.width - 6 - w / 2;
        const rect = box([cx, cy], w / 2 + 2, g.size * 0.7);
        if (overlaps(taken, rect)) continue;
        taken.push(rect);
        return { x: cx, y: cy + g.size * 0.32, anchor: "middle", far: true };
      }
    }
  }
  return null;
}

export function nodeLabels(g: Geometry, s: Scene, view: View, source: PlotSource, sc: Scope,
  display: Display, taken: Box[], socialSamples: Point[]) {
  const spots: { people: (Spot | null)[]; codes: (Spot | null)[] } = { people: [], codes: [] };
  if (view === "between") {
    const { bandH, peopleRows, codeRows, rowH, codeGap, angle } = g.rail;
    spots.people = s.people.map(({ p }, i) => {
      if (!peopleRows) return null;
      const row = source.ranks.people[i] % peopleRows;
      const w = g.peopleW[i] / 2;
      return { x: clamp(p[0], 4 + w, g.width - 4 - w), y: p[1] - bandH / 2 - 7 - row * rowH, anchor: "middle", far: row > 0 };
    });
    spots.codes = s.codes.map(({ p }, i) => {
      const edge = p[1] + bandH / 2;
      if (!codeRows) {
        if (source.ranks.codes[i] % Math.ceil(16 / codeGap)) return null;
        return { x: p[0] + 3, y: edge + 13, anchor: "end", angle: -angle };
      }
      const row = source.ranks.codes[i] % codeRows;
      const w = g.codeW[i] / 2;
      return { x: clamp(p[0], 4 + w, g.width - 4 - w), y: edge + 8 + g.size * 0.8 + row * rowH, anchor: "middle", far: row > 0 };
    });
    return spots;
  }
  const ties = socialSamples.map(p => box(p, 4));
  if (view !== "ena") for (const node of s.people) taken.push(box(node.p, node.r + 1));
  if (view !== "sna") for (const node of s.codes) taken.push(box(node.p, node.r + 1));
  if (view === "ena") for (const p of s.units) if (p) taken.push(box(p, 5));
  if (view !== "fusion") {
    const q = view === "sna" ? s.top : s.bottom;
    for (const x of [q[0][0], q[1][0]]) ties.push({ x0: x - 3, x1: x + 3, y0: q[2][1], y1: q[0][1] });
    for (const y of [q[2][1], q[0][1]]) ties.push({ x0: q[0][0], x1: q[1][0], y0: y - 3, y1: y + 3 });
  }
  for (const [a, b, w] of sc.W) {
    if (!display.W.keeps(w)) continue;
    const u = s.codes[a].p, v = s.codes[b].p;
    for (const t of [0.2, 0.35, 0.5, 0.65, 0.8]) ties.push(box([u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t], 4));
  }
  function centre(nodes: { p: Point }[]): Point {
    return [nodes.reduce((sum, n) => sum + n.p[0], 0) / nodes.length, nodes.reduce((sum, n) => sum + n.p[1], 0) / nodes.length];
  }
  if (view !== "sna") {
    const c = centre(s.codes);
    const order = s.codes.map((_, i) => i).sort((a, b) => s.codes[b].r - s.codes[a].r);
    for (const i of order) {
      const { p, r } = s.codes[i];
      spots.codes[i] = placeLabel(g, p, r, g.codeW[i], unit(c, p), taken, ties, true);
    }
  }
  if (view !== "ena" && g.width >= 700) {
    const c = centre(s.people);
    spots.people = s.people.map(({ p, r }, i) => placeLabel(g, p, r + 2, g.peopleW[i], unit(c, p), taken, ties, false));
  }
  return spots;
}

export function label(spot: Spot | null, text: string, p: Point, r: number, size: number, className: string) {
  if (!spot) return null;
  const { x, y, anchor, angle } = spot;
  const end: Point = [x + (anchor === "start" ? -3 : anchor === "end" ? 3 : 0),
    y + (anchor === "middle" ? (y < p[1] ? 4 : -size * 0.8) : -size * 0.32)];
  return <>
    {spot.far && <line className="leader" {...line(shift(p, unit(p, end), r + 2), end)} />}
    <text x={fix(x)} y={fix(y)} textAnchor={anchor} className={className}
      transform={angle ? `rotate(${angle} ${fix(x)} ${fix(y)})` : undefined}>{text}</text>
  </>;
}
